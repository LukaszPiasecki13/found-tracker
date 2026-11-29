import { expect, test, daysAgo, uniqueName, type Api, type Asset } from './fixtures';
import type { Locator, Page } from '@playwright/test';

// Portfolio valuation and metrics: the numbers on the portfolio details page, the dashboard
// and the REST API are computed by hand from the stub market data
// (`backend/e2e/stub_market_data.py`) and the business rules (ADR-0002 FIFO cost basis,
// ADR-0003 cash per currency, ADR-0004 time-weighted return).

test.describe.configure({ timeout: 180_000 });

// ---------------------------------------------------------------------------------------
// Stub market data, re-implemented independently of the app
// ---------------------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const ANCHOR_MS = Date.UTC(2024, 0, 1);
const DRIFT_DENOMINATOR = 2000; // DAILY_DRIFT = 0.0005 = 1 / 2000

const BASE_PRICE: Record<string, number> = {
  AAPL: 180,
  MSFT: 370,
  CDR: 120,
  'CDR.WA': 120,
  'PKO.WA': 50,
  'PKN.WA': 65,
  'SAP.DE': 140,
};

const USD_PER_UNIT: Record<string, number> = { USD: 1, EUR: 1.1, PLN: 0.25, GBP: 1.25, CHF: 1.125 };

const QUOTE_CURRENCY: Record<string, string> = {
  AAPL: 'USD',
  MSFT: 'USD',
  'CDR.WA': 'PLN',
  'PKO.WA': 'PLN',
  'PKN.WA': 'PLN',
  'SAP.DE': 'EUR',
};

const utcMidnight = (date: Date): number =>
  Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());

const isWeekend = (dayMs: number): boolean => [0, 6].includes(new Date(dayMs).getUTCDay());

/** base * (1 + 0.0005 * days), rounded to 4 decimals; integer arithmetic until the end. */
function priceOn(ticker: string, dayMs: number): number {
  const base = BASE_PRICE[ticker];
  if (base === undefined) throw new Error(`no stub price for ${ticker}`);
  const days = Math.round((dayMs - ANCHOR_MS) / DAY_MS);
  return Math.round((base * (DRIFT_DENOMINATOR + days) * 10_000) / DRIFT_DENOMINATOR) / 10_000;
}

/** Close of the last trading day on or before `dayMs` (weekends carry the Friday close). */
function closeOn(ticker: string, dayMs: number): number {
  let day = dayMs;
  while (isWeekend(day)) day -= DAY_MS;
  return priceOn(ticker, day);
}

const today = (): number => utcMidnight(new Date());
const currentPrice = (ticker: string): number => closeOn(ticker, today());
const fxRate = (from: string, to: string): number => {
  const source = USD_PER_UNIT[from];
  const target = USD_PER_UNIT[to];
  if (source === undefined || target === undefined) throw new Error(`no stub rate ${from}/${to}`);
  return source / target;
};

// ---------------------------------------------------------------------------------------
// API shapes
// ---------------------------------------------------------------------------------------

interface PositionDto {
  asset_id: number;
  quantity: number;
  average_buy_price: number;
  average_fx_rate: number;
  total_fees: number;
  total_dividends: number;
  cost_basis: number;
  cost_basis_in_portfolio_currency: number;
  market_value: number | null;
  unrealized_pnl: number | null;
  return_pct: number | null;
  portfolio_weight_pct: number | null;
  rate_missing: boolean;
  market_value_asset_currency: number | null;
  unrealized_pnl_asset_currency: number | null;
  price_change_pct: number | null;
  fx_rate_applied: number | null;
  price_effect: number | null;
  fx_effect: number | null;
  asset: { ticker: string; current_price: number; currency: { code: string } };
}

interface PortfolioDto {
  id: number;
  name: string;
  base_currency: { code: string; exchange_rate: number };
  cash_balance: number;
  total_deposited: number;
  positions_value: number | null;
  total_value: number | null;
  total_profit_loss: number | null;
  total_return_pct: number | null;
  return_method: string | null;
  total_fees: number;
  rate_missing: boolean;
  positions?: PositionDto[];
}

const getDetail = (api: Api, id: number) => api.get<PortfolioDto>(`/portfolios/${id}`);
const getSummaries = (api: Api) => api.get<PortfolioDto[]>('/portfolios/');
const getPositions = (api: Api, name: string) =>
  api.get<PositionDto[]>('/portfolios/positions', { portfolio_name: name });

// ---------------------------------------------------------------------------------------
// Assertions and parsing helpers
// ---------------------------------------------------------------------------------------

/** API rounding: money 3 decimals, percents 4, rates 6 (plus float noise of the expectation). */
const MONEY_TOL = 0.0006;
const PCT_TOL = 0.00006;
const RATE_TOL = 0.0000006;
/** The UI shows money with 2 decimals (the API value is already rounded to 3). */
const UI_MONEY_TOL = 0.0056;
const UI_PCT_TOL = 0.0056;

function expectNear(actual: number | null, expected: number, tolerance: number, what: string) {
  expect(actual, `${what}: expected ${expected}`).not.toBeNull();
  expect(
    Math.abs((actual ?? Number.NaN) - expected),
    `${what}: ${actual} vs ${expected}`
  ).toBeLessThanOrEqual(tolerance);
}

/** "93 248,00 zł", "+2.34%", "−12,5" ... -> number (NaN for "—"). */
function parseNumber(text: string): number {
  const cleaned = text
    .replace(/[\s\u00a0\u202f]/g, '')
    .replace(/[\u2212\u2013]/g, '-')
    .replace(/,/g, '.')
    .replace(/[^0-9.+-]/g, '');
  return Number.parseFloat(cleaned);
}

async function expectCellNumber(cell: Locator, expected: number, tolerance: number, what: string) {
  await expect
    .poll(async () => Math.abs(parseNumber(await cell.innerText()) - expected), {
      message: `${what} should show ${expected}`,
    })
    .toBeLessThanOrEqual(tolerance);
}

/** The details page and the dashboard ask for a refresh on open; the shared API rate limit
 *  (6/min per IP) would turn that into a console error. Answer the refresh with the stored
 *  positions instead (what the real endpoint returns at once). */
async function answerRefreshFromStore(page: Page): Promise<void> {
  await page.route('**/portfolios/positions/refresh*', async (route) => {
    const stored = await route.fetch({
      method: 'GET',
      url: route.request().url().replace('/positions/refresh', '/positions'),
    });
    await route.fulfill({ response: stored });
  });
}

/**
 * Waits until the background refresh has stored the stub prices (and, when `rates`, the
 * exchange rates) of the portfolios' assets. The daily refresh of the day and the explicit
 * refresh both run in the background, so the call is repeated at most every 12 s.
 */
async function settleMarketData(api: Api, names: string[], rates = true): Promise<void> {
  let lastRefresh = 0;
  await expect
    .poll(
      async () => {
        for (const name of names) {
          const positions = await getPositions(api, name);
          const stale = positions
            .filter(
              (p) =>
                Math.abs(p.asset.current_price - currentPrice(p.asset.ticker)) > 1e-6 ||
                (rates && p.rate_missing)
            )
            .map((p) => p.asset.ticker);
          if (stale.length > 0) {
            if (Date.now() - lastRefresh > 12_000) {
              lastRefresh = Date.now();
              await api.raw(
                'post',
                `/portfolios/positions/refresh?portfolio_name=${encodeURIComponent(name)}`
              );
            }
            return `stale: ${stale.join(',')}`;
          }
        }
        return 'settled';
      },
      { timeout: 150_000, intervals: [2000], message: 'stub prices and rates are stored' }
    )
    .toBe('settled');
}

// ---------------------------------------------------------------------------------------
// Expected valuation (no FIFO assumption inside: the caller passes the cost basis it expects)
// ---------------------------------------------------------------------------------------

interface Holding {
  ticker: string;
  quantity: number;
  /** Cost basis in the asset currency (the sum of the remaining lots). */
  cost: number;
  /** Mean broker rate of the remaining quantity (base currency per asset-currency unit). */
  averageFx: number;
}

interface ExpectedPosition {
  holding: Holding;
  currency: string;
  price: number;
  rate: number;
  marketValue: number;
  costBase: number;
  unrealized: number;
  returnPct: number;
  weightPct: number;
  priceEffect: number;
  fxEffect: number;
}

interface ExpectedPortfolio {
  positions: ExpectedPosition[];
  positionsValue: number;
  totalValue: number;
  profit: number;
}

function expectedValuation(
  base: string,
  cash: number,
  deposited: number,
  holdings: Holding[]
): ExpectedPortfolio {
  const valued = holdings.map((holding) => {
    const currency = QUOTE_CURRENCY[holding.ticker] ?? 'USD';
    const price = currentPrice(holding.ticker);
    const rate = currency === base ? 1 : fxRate(currency, base);
    const costBase = holding.cost * holding.averageFx;
    const marketValue = holding.quantity * price * rate;
    const unrealized = marketValue - costBase;
    const average = holding.cost / holding.quantity;
    return {
      holding,
      currency,
      price,
      rate,
      marketValue,
      costBase,
      unrealized,
      returnPct: (unrealized / costBase) * 100,
      weightPct: 0,
      priceEffect: currency === base ? unrealized : holding.quantity * (price - average) * rate,
      fxEffect: currency === base ? 0 : holding.quantity * average * (rate - holding.averageFx),
    };
  });
  const positionsValue = valued.reduce((sum, p) => sum + p.marketValue, 0);
  const totalValue = cash + positionsValue;
  for (const position of valued) position.weightPct = (position.marketValue / totalValue) * 100;
  return { positions: valued, positionsValue, totalValue, profit: totalValue - deposited };
}

function findPosition(positions: PositionDto[], ticker: string): PositionDto {
  const found = positions.find((p) => p.asset.ticker === ticker);
  if (!found) throw new Error(`position ${ticker} not found`);
  return found;
}

interface PositionChecks {
  /** Cost basis, unrealized P&L, return, effects and price change depend on the cost method. */
  cost: boolean;
}

function expectPositions(
  actual: PositionDto[],
  expected: ExpectedPortfolio,
  checks: PositionChecks
): void {
  expect(actual).toHaveLength(expected.positions.length);
  for (const want of expected.positions) {
    const got = findPosition(actual, want.holding.ticker);
    const label = want.holding.ticker;
    expect(got.rate_missing, `${label} rate_missing`).toBe(false);
    expectNear(got.quantity, want.holding.quantity, 1e-9, `${label} quantity`);
    expectNear(got.asset.current_price, want.price, 1e-6, `${label} current price`);
    expectNear(got.market_value, want.marketValue, MONEY_TOL, `${label} market value`);
    expectNear(got.portfolio_weight_pct, want.weightPct, PCT_TOL, `${label} weight`);
    expectNear(got.fx_rate_applied, want.rate, RATE_TOL, `${label} applied rate`);
    expectNear(
      got.market_value_asset_currency,
      want.holding.quantity * want.price,
      MONEY_TOL,
      `${label} value in asset currency`
    );
    if (!checks.cost) continue;
    expectNear(got.cost_basis, want.holding.cost, MONEY_TOL, `${label} cost basis`);
    expectNear(
      got.cost_basis_in_portfolio_currency,
      want.costBase,
      MONEY_TOL,
      `${label} cost basis in portfolio currency`
    );
    expectNear(got.unrealized_pnl, want.unrealized, MONEY_TOL, `${label} unrealized P&L`);
    expectNear(got.return_pct, want.returnPct, PCT_TOL, `${label} return %`);
    expectNear(got.price_effect, want.priceEffect, MONEY_TOL, `${label} price effect`);
    expectNear(got.fx_effect, want.fxEffect, MONEY_TOL, `${label} FX effect`);
    expectNear(
      got.unrealized_pnl_asset_currency,
      want.holding.quantity * (want.price - want.holding.cost / want.holding.quantity),
      MONEY_TOL,
      `${label} P&L in asset currency`
    );
  }
}

function expectTotals(
  actual: PortfolioDto,
  expected: ExpectedPortfolio,
  cash: number,
  deposited: number
): void {
  expect(actual.rate_missing).toBe(false);
  expectNear(actual.cash_balance, cash, MONEY_TOL, 'cash');
  expectNear(actual.total_deposited, deposited, MONEY_TOL, 'total deposited');
  expectNear(actual.positions_value, expected.positionsValue, MONEY_TOL, 'positions value');
  expectNear(actual.total_value, expected.totalValue, MONEY_TOL, 'total value');
  expectNear(actual.total_profit_loss, expected.profit, MONEY_TOL, 'total profit/loss');
}

// ---------------------------------------------------------------------------------------
// Scenario 1: single-currency PLN portfolio (the reference case)
// ---------------------------------------------------------------------------------------
//
//  d30  deposit 100 000
//  d20  buy CDR.WA 10 @ 120, fee 5       lot A: 10 @ 120.50 (fee included)
//  d15  buy PKO.WA 100 @ 50, fee 10      cost 5 010
//  d10  buy CDR.WA 10 @ 130              lot B: 10 @ 130
//  d5   sell CDR.WA 5 @ 150, fee 2       FIFO takes 5 from lot A
//  d3   dividend CDR.WA 40
//  d2   fee operation 25
//
//  cash = 100000 - 1205 - 5010 - 1300 + 748 + 40 - 25 = 93 248
//  CDR.WA left: 5 @ 120.50 + 10 @ 130 -> FIFO cost 1 902.50 (average method: 15 * 125.25 = 1 878.75)
//  realized (FIFO) = 5 * 150 - 2 - 5 * 120.50 = 145.50

const PLN_CASH = 93_248;
const PLN_DEPOSITED = 100_000;
const PLN_HOLDINGS: Holding[] = [
  { ticker: 'CDR.WA', quantity: 15, cost: 1902.5, averageFx: 1 },
  { ticker: 'PKO.WA', quantity: 100, cost: 5010, averageFx: 1 },
];

interface SeededPortfolio {
  id: number;
  name: string;
}

async function seedPlnPortfolio(api: Api, prefix = 'PLN'): Promise<SeededPortfolio> {
  const name = uniqueName(prefix);
  const portfolio = await api.createPortfolio(name, 'PLN');
  const cdr = await api.asset('CDR.WA');
  const pko = await api.asset('PKO.WA');
  const id = portfolio.id;
  await api.operation(id, {
    operation_type: 'deposit',
    operation_date: daysAgo(30),
    amount: 100000,
  });
  await api.operation(id, {
    operation_type: 'buy',
    operation_date: daysAgo(20),
    asset_id: cdr.id,
    quantity: 10,
    price: 120,
    fee: 5,
  });
  await api.operation(id, {
    operation_type: 'buy',
    operation_date: daysAgo(15),
    asset_id: pko.id,
    quantity: 100,
    price: 50,
    fee: 10,
  });
  await api.operation(id, {
    operation_type: 'buy',
    operation_date: daysAgo(10),
    asset_id: cdr.id,
    quantity: 10,
    price: 130,
  });
  await api.operation(id, {
    operation_type: 'sell',
    operation_date: daysAgo(5),
    asset_id: cdr.id,
    quantity: 5,
    price: 150,
    fee: 2,
  });
  await api.operation(id, {
    operation_type: 'dividend',
    operation_date: daysAgo(3),
    asset_id: cdr.id,
    amount: 40,
  });
  await api.operation(id, { operation_type: 'fee', operation_date: daysAgo(2), amount: 25 });
  return { id, name };
}

const expectedPln = () => expectedValuation('PLN', PLN_CASH, PLN_DEPOSITED, PLN_HOLDINGS);

test.describe('single-currency PLN portfolio', () => {
  test('API: quantities, prices, market values, weights and totals are exact', async ({ api }) => {
    const portfolio = await seedPlnPortfolio(api);
    await settleMarketData(api, [portfolio.name]);

    const detail = await getDetail(api, portfolio.id);
    const expected = expectedPln();

    expect(detail.base_currency.code).toBe('PLN');
    expectTotals(detail, expected, PLN_CASH, PLN_DEPOSITED);
    expectPositions(detail.positions ?? [], expected, { cost: false });

    const cdr = findPosition(detail.positions ?? [], 'CDR.WA');
    expect(cdr.total_fees).toBeCloseTo(7, 6); // 5 + 0 + 2
    expect(cdr.total_dividends).toBeCloseTo(40, 6);
    expect(findPosition(detail.positions ?? [], 'PKO.WA').total_fees).toBeCloseTo(10, 6);
    expect(detail.total_fees).toBeCloseTo(17, 6);

    // The weights of the positions plus the cash share make up the whole portfolio.
    const weights = (detail.positions ?? []).reduce((s, p) => s + (p.portfolio_weight_pct ?? 0), 0);
    expectNear(
      weights + (PLN_CASH / expected.totalValue) * 100,
      100,
      0.001,
      'weights + cash share'
    );
  });

  test('API: total return is the time-weighted return since the first operation (ADR-0004)', async ({
    api,
  }) => {
    const portfolio = await seedPlnPortfolio(api);
    await settleMarketData(api, [portfolio.name]);
    const detail = await getDetail(api, portfolio.id);
    const expected = expectedPln();

    // One external flow (the first deposit): the daily returns telescope to value / deposit - 1.
    expect(detail.return_method).toBe('daily_pp_v1');
    expectNear(
      detail.total_return_pct,
      (expected.totalValue / PLN_DEPOSITED - 1) * 100,
      0.0006,
      'TWR'
    );
  });

  test('API: unrealized P&L uses the FIFO cost basis of the remaining lots (business ADR-0002)', async ({
    api,
  }) => {
    test.fail(
      true,
      'Known gap: FIFO lots (business ADR-0002) are not implemented; the cost basis is the moving average.'
    );
    const portfolio = await seedPlnPortfolio(api);
    await settleMarketData(api, [portfolio.name]);
    const detail = await getDetail(api, portfolio.id);
    const expected = expectedPln();

    const cdr = findPosition(detail.positions ?? [], 'CDR.WA');
    // 5 left of lot A (120.50) + all of lot B (130) = 1 902.50; the average method gives 1 878.75.
    expectNear(cdr.cost_basis_in_portfolio_currency, 1902.5, MONEY_TOL, 'CDR.WA FIFO cost basis');
    const cdrExpected = expected.positions[0];
    expect(cdrExpected).toBeDefined();
    expectNear(
      cdr.unrealized_pnl,
      cdrExpected?.unrealized ?? Number.NaN,
      MONEY_TOL,
      'CDR.WA unrealized P&L'
    );
    expectNear(cdr.return_pct, cdrExpected?.returnPct ?? Number.NaN, PCT_TOL, 'CDR.WA return %');
    expectPositions(detail.positions ?? [], expected, { cost: true });
  });

  test('API: realized profit of the portfolio is reported (ADR-0002 decision 6)', async ({
    api,
  }) => {
    test.fail(
      true,
      'Known gap: realized P&L (ADR-0002 decision 6) is not reported anywhere yet (roadmap E8.x).'
    );
    const portfolio = await seedPlnPortfolio(api);
    const detail = await getDetail(api, portfolio.id);
    // FIFO realized result of the one sale: 5 * 150 - 2 - 5 * 120.50 = 145.50.
    const realizedKey = Object.keys(detail).find((key) => key.includes('realized'));
    expect(realizedKey, 'a realized P&L field on the portfolio').toBeDefined();
    expect(Number((detail as unknown as Record<string, unknown>)[realizedKey ?? '']))
      // The key is only known at runtime, hence the cast: the DTO has no such field yet.
      .toBeCloseTo(145.5, 3);
  });

  test('API: GET /portfolios/{id}, GET /portfolios/ and GET /portfolios/positions agree', async ({
    api,
  }) => {
    const portfolio = await seedPlnPortfolio(api);
    await settleMarketData(api, [portfolio.name]);

    const detail = await getDetail(api, portfolio.id);
    const summaries = await getSummaries(api);
    const positions = await getPositions(api, portfolio.name);
    const summary = summaries.find((s) => s.id === portfolio.id);
    expect(summary).toBeDefined();

    for (const key of [
      'cash_balance',
      'total_deposited',
      'positions_value',
      'total_value',
      'total_profit_loss',
      'total_return_pct',
      'return_method',
      'total_fees',
      'rate_missing',
    ] as const) {
      expect(summary?.[key], `summary.${key}`).toEqual(detail[key]);
    }
    const essentials = (list: PositionDto[]) =>
      list
        .map((p) => ({
          asset_id: p.asset_id,
          quantity: p.quantity,
          market_value: p.market_value,
          unrealized_pnl: p.unrealized_pnl,
          return_pct: p.return_pct,
          weight: p.portfolio_weight_pct,
          rate_missing: p.rate_missing,
        }))
        .sort((a, b) => a.asset_id - b.asset_id);
    const fromDetail = essentials(detail.positions ?? []);
    const fromList = essentials(positions);
    expect(fromList).toEqual(fromDetail);

    // The portfolio total is the sum of the position values plus cash.
    const sum = positions.reduce((s, p) => s + (p.market_value ?? 0), 0);
    expectNear(detail.positions_value, sum, 0.0011, 'positions value = sum of positions');
    expectNear(detail.total_value, sum + detail.cash_balance, 0.0011, 'total = positions + cash');
  });

  test('details page shows the same numbers as the API', async ({ api, appPage }) => {
    const portfolio = await seedPlnPortfolio(api);
    await settleMarketData(api, [portfolio.name]);
    const detail = await getDetail(api, portfolio.id);
    const expected = expectedPln();
    await answerRefreshFromStore(appPage);

    await appPage.goto(`/pockets/${encodeURIComponent(portfolio.name)}`);
    await expect(appPage.getByRole('heading', { name: portfolio.name })).toBeVisible();

    const card = (label: string) => appPage.getByText(label, { exact: true }).locator('..');
    await expect(card('Saldo gotówkowe')).toContainText('93 248,00 zł');
    await expectCellNumber(
      card('Wartość pozycji'),
      expected.positionsValue,
      UI_MONEY_TOL,
      'positions value'
    );
    await expectCellNumber(
      card('Całkowita wartość'),
      expected.totalValue,
      UI_MONEY_TOL,
      'total value'
    );
    await expect(card('Zysk/Strata')).toContainText(/Zwrot \(TWR\): [+-]?\d+[.,]\d{2}%/);
    const profitText = await card('Zysk/Strata').innerText();
    expectNear(
      parseNumber(profitText.split('Zwrot')[0] ?? ''),
      expected.profit,
      UI_MONEY_TOL,
      'profit/loss card'
    );
    const twrMatch = /Zwrot \(TWR\):\s*([-+\u2212]?[\d.,]+)%/.exec(profitText);
    expectNear(
      parseNumber(twrMatch?.[1] ?? ''),
      detail.total_return_pct ?? Number.NaN,
      UI_PCT_TOL,
      'TWR card'
    );

    for (const want of expected.positions) {
      const dto = findPosition(detail.positions ?? [], want.holding.ticker);
      const row = appPage
        .getByRole('row')
        .filter({ has: appPage.getByText(want.holding.ticker, { exact: true }) });
      const cells = row.getByRole('cell');
      const label = want.holding.ticker;
      // 0 expand, 1 ticker, 2 class, 3 quantity, 4 average price, 5 current price,
      // 6 price change, 7 value, 8 P&L, 9 return, 10 weight
      await expectCellNumber(cells.nth(3), want.holding.quantity, 0.00005, `${label} quantity`);
      await expectCellNumber(cells.nth(5), want.price, 0.0051, `${label} current price`);
      await expect(cells.nth(5)).toContainText('PLN');
      await expectCellNumber(cells.nth(7), want.marketValue, UI_MONEY_TOL, `${label} market value`);
      await expectCellNumber(cells.nth(10), want.weightPct, UI_PCT_TOL, `${label} weight`);
      // Cost-dependent columns must at least equal what the API reports.
      await expectCellNumber(cells.nth(4), dto.average_buy_price, 0.0051, `${label} average price`);
      await expectCellNumber(
        cells.nth(8),
        dto.unrealized_pnl ?? Number.NaN,
        UI_MONEY_TOL,
        `${label} P&L`
      );
      await expectCellNumber(
        cells.nth(9),
        dto.return_pct ?? Number.NaN,
        UI_PCT_TOL,
        `${label} return`
      );
    }

    const footer = appPage.getByRole('row').filter({ hasText: 'Suma' });
    await expectCellNumber(
      footer.getByRole('cell').nth(1),
      expected.positionsValue,
      UI_MONEY_TOL,
      'footer value'
    );
  });

  test('details page formats numbers the Polish way', async ({ api, appPage }) => {
    const portfolio = await seedPlnPortfolio(api);
    await settleMarketData(api, [portfolio.name]);
    await answerRefreshFromStore(appPage);

    await appPage.goto(`/pockets/${encodeURIComponent(portfolio.name)}`);
    const row = appPage
      .getByRole('row')
      .filter({ has: appPage.getByText('CDR.WA', { exact: true }) });
    const cells = row.getByRole('cell');

    // Currency: Polish grouping and decimal comma, symbol after the amount.
    await expect(appPage.getByText('Saldo gotówkowe', { exact: true }).locator('..')).toContainText(
      /^Saldo gotówkowe\s*93\s248,00\szł$/
    );
    // Asset-currency prices use the ISO code.
    await expect(cells.nth(5)).toHaveText(/^\d+,\d{2}\sPLN$/);
    // Percentages and quantities are numbers shown to a Polish user: decimal comma.
    await expect(cells.nth(3)).toHaveText(/^15(,0+)?$/);
    await expect(cells.nth(10)).toHaveText(/^\d+,\d{2}%$/);
    await expect(cells.nth(9)).toHaveText(/^[+\-\u2212]?\d+,\d{2}%$/);
  });

  test('dashboard list card and overview tiles agree with the API', async ({ api, appPage }) => {
    const portfolio = await seedPlnPortfolio(api);
    await settleMarketData(api, [portfolio.name]);
    const detail = await getDetail(api, portfolio.id);
    const expected = expectedPln();

    await appPage.goto('/');
    const card = appPage
      .locator('.MuiCard-root')
      .filter({ has: appPage.getByRole('link', { name: portfolio.name }) });
    await expect(card).toContainText('93 248,00 zł'); // cash
    await expect(card).toContainText('100 000,00 zł'); // deposits
    const profitLine = await card.getByText(/\(TWR/).innerText();
    expectNear(
      parseNumber(profitLine.split('(')[0] ?? ''),
      expected.profit,
      UI_MONEY_TOL,
      'card profit'
    );
    const cardTwr = /TWR\s*([-+\u2212]?[\d.,]+)%/.exec(profitLine);
    expectNear(
      parseNumber(cardTwr?.[1] ?? ''),
      detail.total_return_pct ?? Number.NaN,
      UI_PCT_TOL,
      'card TWR'
    );

    const tile = (label: string) =>
      appPage
        .getByText(label, { exact: true })
        .locator('xpath=ancestor::div[contains(@class,"MuiCardContent-root")]')
        .first();
    // Tiles round to whole złoty.
    await expectCellNumber(
      tile('Całkowita wartość').locator('p.MuiTypography-h4').first(),
      expected.totalValue,
      0.5001,
      'tile value'
    );
    await expectCellNumber(
      tile('Zysk/Strata').locator('p.MuiTypography-h4'),
      expected.profit,
      0.5001,
      'tile profit'
    );
    await expect(tile('Zysk/Strata').locator('p.MuiTypography-h4')).toHaveText(/^\+/);
    await expect(tile('Zainwestowane').locator('p.MuiTypography-h4')).toHaveText(/^100\s000\szł$/);
    await expect(tile('Portfele').locator('p.MuiTypography-h4')).toHaveText('1');
    const tileTwr = /([-+\u2212]\d+[.,]\d{2})%/.exec(await tile('Zysk/Strata').innerText());
    expectNear(
      parseNumber(tileTwr?.[1] ?? ''),
      detail.total_return_pct ?? Number.NaN,
      UI_PCT_TOL,
      'tile TWR'
    );
  });

  test('opening the details page brings the held assets to the stub prices', async ({
    api,
    appPage,
    consoleErrors,
  }) => {
    const portfolio = await seedPlnPortfolio(api);
    await appPage.goto(`/pockets/${encodeURIComponent(portfolio.name)}`);
    const cells = (ticker: string) =>
      appPage
        .getByRole('row')
        .filter({ has: appPage.getByText(ticker, { exact: true }) })
        .getByRole('cell');

    // The page asks for a refresh and polls the stored positions until the prices change.
    for (const ticker of ['CDR.WA', 'PKO.WA']) {
      await expectCellNumber(cells(ticker).nth(5), currentPrice(ticker), 0.0051, `${ticker} price`);
    }
    // A 429 from the shared refresh rate limit is logged by the browser; it is not the app's error.
    const unexpected = consoleErrors.filter((message) => !message.includes('429'));
    consoleErrors.splice(0, consoleErrors.length, ...unexpected);
  });

  test('an empty portfolio is valued at zero without a return', async ({ api, appPage }) => {
    const name = uniqueName('Empty');
    const portfolio = await api.createPortfolio(name, 'PLN');
    const detail = await getDetail(api, portfolio.id);

    expect(detail.cash_balance).toBe(0);
    expect(detail.positions).toEqual([]);
    expect(detail.rate_missing).toBe(false);
    expect(detail.total_value ?? 0).toBe(0);
    expect(detail.total_return_pct).toBeNull();

    await answerRefreshFromStore(appPage);
    await appPage.goto(`/pockets/${encodeURIComponent(name)}`);
    await expect(appPage.getByText('Brak pozycji w tym portfelu')).toBeVisible();
    await expect(appPage.getByText('Saldo gotówkowe', { exact: true }).locator('..')).toContainText(
      '0,00 zł'
    );
    await expect(appPage.getByText(/Zwrot \(TWR\): —/)).toBeVisible();
  });

  test('deleting an operation and closing a position update every number', async ({ api }) => {
    const portfolio = await seedPlnPortfolio(api);
    await settleMarketData(api, [portfolio.name]);

    const operations = await api.get<{ id: number; operation_type: string }[]>(
      '/portfolios/operations',
      { portfolio_name: portfolio.name }
    );
    const feeOperation = operations.find((o) => o.operation_type === 'fee');
    expect(feeOperation).toBeDefined();
    expect((await api.raw('delete', `/portfolios/operations/${feeOperation?.id}`)).status()).toBe(
      204
    );

    let detail = await getDetail(api, portfolio.id);
    const cash = PLN_CASH + 25;
    expectNear(detail.cash_balance, cash, MONEY_TOL, 'cash after deleting the fee');
    const afterDelete = expectedValuation('PLN', cash, PLN_DEPOSITED, PLN_HOLDINGS);
    expectNear(detail.total_value, afterDelete.totalValue, MONEY_TOL, 'total value after delete');
    expectNear(detail.total_profit_loss, afterDelete.profit, MONEY_TOL, 'profit after delete');

    // Sell the whole PKO.WA position at the stub price: it disappears, cash grows by the proceeds.
    const pko = await api.asset('PKO.WA');
    const price = currentPrice('PKO.WA');
    await api.operation(portfolio.id, {
      operation_type: 'sell',
      operation_date: daysAgo(1),
      asset_id: pko.id,
      quantity: 100,
      price,
    });
    detail = await getDetail(api, portfolio.id);
    expect((detail.positions ?? []).map((p) => p.asset.ticker)).toEqual(['CDR.WA']);
    const cashAfterSale = cash + 100 * price;
    expectNear(detail.cash_balance, cashAfterSale, MONEY_TOL, 'cash after closing PKO.WA');
    const final = expectedValuation('PLN', cashAfterSale, PLN_DEPOSITED, [
      PLN_HOLDINGS[0] as Holding,
    ]);
    expectNear(detail.total_value, final.totalValue, MONEY_TOL, 'total value after closing PKO.WA');
    expectNear(
      detail.positions?.[0]?.portfolio_weight_pct ?? null,
      final.positions[0]?.weightPct ?? 0,
      PCT_TOL,
      'weight'
    );
  });
});

// ---------------------------------------------------------------------------------------
// Time-weighted return with external flows (ADR-0004)
// ---------------------------------------------------------------------------------------

interface FlowOperation {
  daysAgo: number;
  kind: 'deposit' | 'withdrawal' | 'buy';
  amount?: number;
  quantity?: number;
  price?: number;
}

/** Daily-chained TWR (Portfolio Performance convention) of a PLN portfolio holding CDR.WA. */
function expectedTwr(operations: FlowOperation[]): number {
  const dayOf = (op: FlowOperation) => today() - op.daysAgo * DAY_MS;
  const first = Math.min(...operations.map(dayOf));
  let cash = 0;
  let quantity = 0;
  let previousValue = 0;
  let index = 1;
  for (let day = first; day <= today(); day += DAY_MS) {
    let inflow = 0;
    let outflow = 0;
    for (const op of operations.filter((o) => dayOf(o) === day)) {
      if (op.kind === 'deposit') {
        cash += op.amount ?? 0;
        inflow += op.amount ?? 0;
      } else if (op.kind === 'withdrawal') {
        cash -= op.amount ?? 0;
        outflow += op.amount ?? 0;
      } else {
        cash -= (op.quantity ?? 0) * (op.price ?? 0);
        quantity += op.quantity ?? 0;
      }
    }
    const value = cash + quantity * closeOn('CDR.WA', day);
    const denominator = previousValue + inflow;
    index *= denominator === 0 ? 1 : (value + outflow) / denominator;
    previousValue = value;
  }
  return (index - 1) * 100;
}

test('TWR chains daily returns around deposits and withdrawals', async ({ api }) => {
  const operations: FlowOperation[] = [
    { daysAgo: 30, kind: 'deposit', amount: 10_000 },
    { daysAgo: 29, kind: 'buy', quantity: 50, price: 120 },
    { daysAgo: 10, kind: 'deposit', amount: 10_000 },
    { daysAgo: 5, kind: 'withdrawal', amount: 3_000 },
  ];
  const name = uniqueName('Flows');
  const portfolio = await api.createPortfolio(name, 'PLN');
  const cdr = await api.asset('CDR.WA');
  for (const op of operations) {
    await api.operation(
      portfolio.id,
      op.kind === 'buy'
        ? {
            operation_type: 'buy',
            operation_date: daysAgo(op.daysAgo),
            asset_id: cdr.id,
            quantity: op.quantity ?? 0,
            price: op.price ?? 0,
          }
        : { operation_type: op.kind, operation_date: daysAgo(op.daysAgo), amount: op.amount ?? 0 }
    );
  }
  await settleMarketData(api, [name]);

  const detail = await getDetail(api, portfolio.id);
  expect(detail.return_method).toBe('daily_pp_v1');
  expectNear(detail.total_deposited, 17_000, MONEY_TOL, 'deposits net of the withdrawal');
  expectNear(detail.total_return_pct, expectedTwr(operations), 0.0006, 'TWR with external flows');

  // Not the naive ratio against net deposits: the timing of the flows matters.
  const naive = ((detail.total_profit_loss ?? 0) / detail.total_deposited) * 100;
  expect(Math.abs((detail.total_return_pct ?? 0) - naive)).toBeGreaterThan(0.01);
});

// ---------------------------------------------------------------------------------------
// Multi-currency valuation
// ---------------------------------------------------------------------------------------

interface ForeignSetup {
  portfolio: SeededPortfolio;
  cash: number;
  deposited: number;
  holdings: Holding[];
  /** Broker rate of the last trade per ticker: what the return calculation converts at. */
  lastTradeFx: Record<string, number>;
}

async function seedForeign(
  api: Api,
  base: 'PLN' | 'EUR' | 'USD',
  deposit: number,
  trades: { ticker: string; quantity: number; price: number; fx: number; day: number }[]
): Promise<ForeignSetup> {
  const name = uniqueName(`${base} base`);
  const created = await api.createPortfolio(name, base);
  await api.operation(created.id, {
    operation_type: 'deposit',
    operation_date: daysAgo(30),
    amount: deposit,
  });
  let cash = deposit;
  const holdings: Holding[] = [];
  const lastTradeFx: Record<string, number> = {};
  for (const trade of trades) {
    const asset: Asset = await api.asset(trade.ticker);
    await api.operation(created.id, {
      operation_type: 'buy',
      operation_date: daysAgo(trade.day),
      asset_id: asset.id,
      quantity: trade.quantity,
      price: trade.price,
      fx_rate: trade.fx,
    });
    cash -= trade.quantity * trade.price * trade.fx;
    holdings.push({
      ticker: trade.ticker,
      quantity: trade.quantity,
      cost: trade.quantity * trade.price,
      averageFx: trade.fx,
    });
    lastTradeFx[trade.ticker] = trade.fx;
  }
  return { portfolio: { id: created.id, name }, cash, deposited: deposit, holdings, lastTradeFx };
}

async function verifyForeignApi(api: Api, setup: ForeignSetup, base: string): Promise<void> {
  await settleMarketData(api, [setup.portfolio.name]);
  const expected = expectedValuation(base, setup.cash, setup.deposited, setup.holdings);
  const detail = await getDetail(api, setup.portfolio.id);
  expectTotals(detail, expected, setup.cash, setup.deposited);
  expectPositions(detail.positions ?? [], expected, { cost: true });

  // The profit splits into a price effect and an FX effect.
  for (const position of detail.positions ?? []) {
    expectNear(
      (position.price_effect ?? 0) + (position.fx_effect ?? 0),
      position.unrealized_pnl ?? Number.NaN,
      0.0012,
      `${position.asset.ticker} price + FX effect`
    );
  }

  // Assets in another currency than the portfolio are converted at the last trade's rate.
  expect(detail.return_method).toBe('daily_pp_v1+trade_fx');
  const convertedToday = setup.holdings.reduce(
    (sum, h) => sum + h.quantity * currentPrice(h.ticker) * (setup.lastTradeFx[h.ticker] ?? 1),
    0
  );
  expectNear(
    detail.total_return_pct,
    ((setup.cash + convertedToday) / setup.deposited - 1) * 100,
    0.0006,
    'TWR (last-trade FX approximation)'
  );

  const summary = (await getSummaries(api)).find((s) => s.id === setup.portfolio.id);
  expect(summary?.total_value).toEqual(detail.total_value);
  expect(summary?.total_return_pct).toEqual(detail.total_return_pct);
  const listed = await getPositions(api, setup.portfolio.name);
  expectPositions(listed, expected, { cost: true });
}

const PLN_WITH_FOREIGN = [
  { ticker: 'AAPL', quantity: 10, price: 150, fx: 3.8, day: 20 },
  { ticker: 'SAP.DE', quantity: 10, price: 150, fx: 4, day: 15 },
];

test.describe('multi-currency valuation', () => {
  test('API: PLN portfolio holding USD and EUR assets is valued at USD 4 PLN and EUR 4.4 PLN', async ({
    api,
  }) => {
    const setup = await seedForeign(api, 'PLN', 100_000, PLN_WITH_FOREIGN);
    await verifyForeignApi(api, setup, 'PLN');

    const detail = await getDetail(api, setup.portfolio.id);
    const aapl = findPosition(detail.positions ?? [], 'AAPL');
    const sap = findPosition(detail.positions ?? [], 'SAP.DE');
    expect(aapl.fx_rate_applied).toBe(4);
    expect(sap.fx_rate_applied).toBe(4.4);
    expectNear(aapl.market_value, 10 * currentPrice('AAPL') * 4, MONEY_TOL, 'AAPL in PLN');
    expectNear(sap.market_value, 10 * currentPrice('SAP.DE') * 4.4, MONEY_TOL, 'SAP.DE in PLN');
    // AAPL: bought at 3.8, now 4 -> FX effect 10 * 150 * 0.2 = 300; SAP.DE: 10 * 150 * 0.4 = 600.
    expectNear(aapl.fx_effect, 300, MONEY_TOL, 'AAPL FX effect');
    expectNear(sap.fx_effect, 600, MONEY_TOL, 'SAP.DE FX effect');
  });

  test('API: EUR portfolio holding PLN and USD assets', async ({ api }) => {
    const setup = await seedForeign(api, 'EUR', 10_000, [
      { ticker: 'CDR.WA', quantity: 10, price: 120, fx: 0.23, day: 20 },
      { ticker: 'PKO.WA', quantity: 100, price: 50, fx: 0.22, day: 15 },
      { ticker: 'AAPL', quantity: 5, price: 150, fx: 0.9, day: 10 },
    ]);
    await verifyForeignApi(api, setup, 'EUR');

    const detail = await getDetail(api, setup.portfolio.id);
    expectNear(
      findPosition(detail.positions ?? [], 'CDR.WA').fx_rate_applied,
      0.25 / 1.1,
      RATE_TOL,
      'PLN->EUR'
    );
    expectNear(
      findPosition(detail.positions ?? [], 'AAPL').fx_rate_applied,
      1 / 1.1,
      RATE_TOL,
      'USD->EUR'
    );
  });

  test('API: USD portfolio holding PLN and EUR assets', async ({ api }) => {
    const setup = await seedForeign(api, 'USD', 5_000, [
      { ticker: 'CDR.WA', quantity: 10, price: 120, fx: 0.26, day: 20 },
      { ticker: 'SAP.DE', quantity: 3, price: 140, fx: 1.15, day: 15 },
    ]);
    await verifyForeignApi(api, setup, 'USD');

    const detail = await getDetail(api, setup.portfolio.id);
    expect(findPosition(detail.positions ?? [], 'CDR.WA').fx_rate_applied).toBe(0.25);
    expectNear(
      findPosition(detail.positions ?? [], 'SAP.DE').fx_rate_applied,
      1.1,
      RATE_TOL,
      'EUR->USD'
    );
  });

  test('a foreign portfolio is valued right after it is set up, with no manual refresh', async ({
    api,
  }) => {
    // On a database that has never stored exchange rates (the seed only fills the cached
    // `currency.exchange_rate`, the history table `assets_fx_rate` is empty), every position
    // quoted in another currency comes back `rate_missing` until the day's background refresh
    // has stored the rates. A user who has just created a foreign portfolio must not see that.
    const setup = await seedForeign(api, 'PLN', 100_000, PLN_WITH_FOREIGN);
    const detail = await getDetail(api, setup.portfolio.id);
    expect(detail.rate_missing).toBe(false);
    expect(detail.positions_value).not.toBeNull();
    expect((detail.positions ?? []).map((p) => p.rate_missing)).toEqual([false, false]);
  });

  test('UI: details page of a PLN portfolio with USD and EUR assets', async ({ api, appPage }) => {
    const setup = await seedForeign(api, 'PLN', 100_000, PLN_WITH_FOREIGN);
    await settleMarketData(api, [setup.portfolio.name]);
    const expected = expectedValuation('PLN', setup.cash, setup.deposited, setup.holdings);
    await answerRefreshFromStore(appPage);

    await appPage.goto(`/pockets/${encodeURIComponent(setup.portfolio.name)}`);
    await expect(appPage.getByRole('heading', { name: setup.portfolio.name })).toBeVisible();
    await expect(appPage.getByText('Brak kursu')).toHaveCount(0);

    const card = (label: string) => appPage.getByText(label, { exact: true }).locator('..');
    await expectCellNumber(
      card('Wartość pozycji'),
      expected.positionsValue,
      UI_MONEY_TOL,
      'positions value'
    );
    await expectCellNumber(
      card('Całkowita wartość'),
      expected.totalValue,
      UI_MONEY_TOL,
      'total value'
    );

    for (const want of expected.positions) {
      const row = appPage
        .getByRole('row')
        .filter({ has: appPage.getByText(want.holding.ticker, { exact: true }) });
      const cells = row.getByRole('cell');
      await expect(cells.nth(5)).toContainText(want.currency); // asset price in its own currency
      await expectCellNumber(cells.nth(5), want.price, 0.0051, `${want.holding.ticker} price`);
      await expectCellNumber(cells.nth(7), want.marketValue, UI_MONEY_TOL, 'value in PLN');
      await expectCellNumber(cells.nth(8), want.unrealized, UI_MONEY_TOL, 'P&L in PLN');
      await expectCellNumber(cells.nth(9), want.returnPct, UI_PCT_TOL, 'return');
      await expectCellNumber(cells.nth(10), want.weightPct, UI_PCT_TOL, 'weight');
    }
  });

  test('UI: the expanded position row shows cost and the price/FX split of the profit', async ({
    api,
    appPage,
  }) => {
    const setup = await seedForeign(api, 'PLN', 100_000, PLN_WITH_FOREIGN);
    await settleMarketData(api, [setup.portfolio.name]);
    const detail = await getDetail(api, setup.portfolio.id);
    await answerRefreshFromStore(appPage);
    await appPage.goto(`/pockets/${encodeURIComponent(setup.portfolio.name)}`);
    const sapRow = appPage
      .getByRole('row')
      .filter({ has: appPage.getByText('SAP.DE', { exact: true }) });
    await sapRow.getByRole('button', { name: 'Szczegóły pozycji' }).click();
    const detailValue = (label: string) =>
      appPage.getByText(label, { exact: true }).locator('xpath=following-sibling::*[1]');
    const sap = findPosition(detail.positions ?? [], 'SAP.DE');
    await expectCellNumber(
      detailValue('Efekt kursu'),
      sap.fx_effect ?? Number.NaN,
      UI_MONEY_TOL,
      'FX effect'
    );
    await expectCellNumber(
      detailValue('Efekt ceny'),
      sap.price_effect ?? Number.NaN,
      UI_MONEY_TOL,
      'price effect'
    );
    await expectCellNumber(detailValue('Koszt'), 6000, UI_MONEY_TOL, 'cost in PLN');
    await expect(detailValue('Koszt')).toContainText('zł');
  });

  test('UI: dashboard converts EUR and USD portfolios to PLN', async ({ api, appPage }) => {
    const pln = await seedPlnPortfolio(api, 'Dash PLN');
    const eur = await seedForeign(api, 'EUR', 10_000, [
      { ticker: 'CDR.WA', quantity: 10, price: 120, fx: 0.23, day: 20 },
      { ticker: 'AAPL', quantity: 5, price: 150, fx: 0.9, day: 10 },
    ]);
    const usd = await seedForeign(api, 'USD', 5_000, [
      { ticker: 'PKO.WA', quantity: 100, price: 50, fx: 0.26, day: 20 },
    ]);
    await settleMarketData(api, [pln.name, eur.portfolio.name, usd.portfolio.name]);

    const summaries = await getSummaries(api);
    const toPln = (code: string) => fxRate(code, 'PLN');
    let totalValue = 0;
    let totalProfit = 0;
    let deposited = 0;
    let weightedReturn = 0;
    for (const summary of summaries) {
      const factor = toPln(summary.base_currency.code);
      const value = (summary.total_value ?? Number.NaN) * factor;
      totalValue += value;
      totalProfit += (summary.total_profit_loss ?? Number.NaN) * factor;
      deposited += summary.total_deposited * factor;
      weightedReturn += value * (summary.total_return_pct ?? Number.NaN);
    }
    expect(summaries).toHaveLength(3);

    await appPage.goto('/');
    const tile = (label: string) =>
      appPage
        .getByText(label, { exact: true })
        .locator('xpath=ancestor::div[contains(@class,"MuiCardContent-root")]')
        .first();
    await expect(tile('Portfele').locator('p.MuiTypography-h4')).toHaveText('3');
    await expectCellNumber(
      tile('Całkowita wartość').locator('p.MuiTypography-h4').first(),
      totalValue,
      0.5001,
      'total value in PLN'
    );
    await expectCellNumber(
      tile('Zysk/Strata').locator('p.MuiTypography-h4'),
      totalProfit,
      0.5001,
      'profit in PLN'
    );
    await expectCellNumber(
      tile('Zainwestowane').locator('p.MuiTypography-h4'),
      deposited,
      0.5001,
      'deposits in PLN'
    );
    const approx = /([-+\u2212]\d+[.,]\d{2})%/.exec(await tile('Zysk/Strata').innerText());
    expectNear(
      parseNumber(approx?.[1] ?? ''),
      weightedReturn / totalValue,
      UI_PCT_TOL,
      'weighted TWR'
    );

    // Each portfolio card shows the figures in its own base currency.
    const eurCard = appPage
      .locator('.MuiCard-root')
      .filter({ has: appPage.getByRole('link', { name: eur.portfolio.name }) });
    await expect(eurCard).toContainText('€');
    const eurSummary = summaries.find((s) => s.id === eur.portfolio.id);
    const eurProfit = (await eurCard.getByText(/\(TWR/).innerText()).split('(')[0] ?? '';
    expectNear(
      parseNumber(eurProfit),
      eurSummary?.total_profit_loss ?? Number.NaN,
      UI_MONEY_TOL,
      'EUR card profit'
    );
    const usdCard = appPage
      .locator('.MuiCard-root')
      .filter({ has: appPage.getByRole('link', { name: usd.portfolio.name }) });
    await expect(usdCard).toContainText(/Saldo gotówkowe[\d\s,]+USD/);
  });
});

// ---------------------------------------------------------------------------------------
// Missing exchange rate
// ---------------------------------------------------------------------------------------

test.describe('rate_missing', () => {
  // XTS is created without a rate (see `backend/e2e/stub_server.py`) and no provider quotes it, so it never gets a
  // rate in the history: any position that needs XTS cannot be valued.
  async function seedUnquotedPortfolio(api: Api): Promise<SeededPortfolio> {
    const name = uniqueName('XTS base');
    const portfolio = await api.createPortfolio(name, 'XTS');
    const aapl = await api.asset('AAPL');
    await api.operation(portfolio.id, {
      operation_type: 'deposit',
      operation_date: daysAgo(30),
      amount: 1_000_000,
    });
    await api.operation(portfolio.id, {
      operation_type: 'buy',
      operation_date: daysAgo(10),
      asset_id: aapl.id,
      quantity: 10,
      price: 150,
      fx_rate: 150,
    });
    return { id: portfolio.id, name };
  }

  test('API: totals and position values are null, the asset-currency view stays', async ({
    api,
  }) => {
    const portfolio = await seedUnquotedPortfolio(api);
    await settleMarketData(api, [portfolio.name], false);

    const detail = await getDetail(api, portfolio.id);
    expect(detail.rate_missing).toBe(true);
    expect(detail.positions_value).toBeNull();
    expect(detail.total_value).toBeNull();
    expect(detail.total_profit_loss).toBeNull();
    expect(detail.total_return_pct).toBeNull();
    expectNear(detail.cash_balance, 1_000_000 - 10 * 150 * 150, MONEY_TOL, 'cash');

    const aapl = findPosition(detail.positions ?? [], 'AAPL');
    expect(aapl.rate_missing).toBe(true);
    expect(aapl.market_value).toBeNull();
    expect(aapl.unrealized_pnl).toBeNull();
    expect(aapl.return_pct).toBeNull();
    expect(aapl.portfolio_weight_pct).toBeNull();
    expect(aapl.fx_rate_applied).toBeNull();
    expectNear(aapl.cost_basis_in_portfolio_currency, 225_000, MONEY_TOL, 'cost needs no rate');
    expectNear(
      aapl.market_value_asset_currency,
      10 * currentPrice('AAPL'),
      MONEY_TOL,
      'value in USD'
    );

    const summary = (await getSummaries(api)).find((s) => s.id === portfolio.id);
    expect(summary?.rate_missing).toBe(true);
    expect(summary?.total_value).toBeNull();
    const listed = findPosition(await getPositions(api, portfolio.name), 'AAPL');
    expect(listed.rate_missing).toBe(true);
    expect(listed.market_value).toBeNull();
  });

  test('UI: details page and dashboard flag the missing rate instead of partial sums', async ({
    api,
    appPage,
  }) => {
    const portfolio = await seedUnquotedPortfolio(api);
    await settleMarketData(api, [portfolio.name], false);
    await answerRefreshFromStore(appPage);

    await appPage.goto(`/pockets/${encodeURIComponent(portfolio.name)}`);
    await expect(
      appPage.getByText('Dla części pozycji brakuje kursu waluty wobec waluty portfela', {
        exact: false,
      })
    ).toBeVisible();
    const card = (label: string) => appPage.getByText(label, { exact: true }).locator('..');
    for (const label of ['Wartość pozycji', 'Całkowita wartość', 'Zysk/Strata']) {
      await expect(card(label).getByText('Brak kursu')).toBeVisible();
    }
    const row = appPage
      .getByRole('row')
      .filter({ has: appPage.getByText('AAPL', { exact: true }) });
    await expect(row.getByText('Brak kursu')).toBeVisible();
    await expect(row.getByRole('cell').nth(8)).toHaveText('—');
    await expect(row.getByRole('cell').nth(10)).toHaveText('—');
    await expect(card('Saldo gotówkowe')).toContainText('775 000');

    await appPage.goto('/');
    await expect(
      appPage.getByText('Liczba portfeli z pozycjami bez kursu waluty: 1', { exact: false })
    ).toBeVisible();
    const pocketCard = appPage
      .locator('.MuiCard-root')
      .filter({ has: appPage.getByRole('link', { name: portfolio.name }) });
    await expect(pocketCard.getByText('Brak kursu')).toBeVisible();
    // The unvalued portfolio is left out of every sum.
    const tile = (label: string) =>
      appPage
        .getByText(label, { exact: true })
        .locator('xpath=ancestor::div[contains(@class,"MuiCardContent-root")]')
        .first();
    await expect(tile('Całkowita wartość').locator('p.MuiTypography-h4').first()).toHaveText(
      '0 zł'
    );
    await expect(tile('Zainwestowane').locator('p.MuiTypography-h4')).toHaveText('0 zł');
  });
});

// ---------------------------------------------------------------------------------------
// Multi-currency cash (business ADR-0003)
// ---------------------------------------------------------------------------------------

test('API: cash is reported per currency (ADR-0003 decision 6)', async ({ api }) => {
  test.fail(
    true,
    'Known gap: multi-currency cash (business ADR-0003) is not implemented; cash is one balance in the base currency.'
  );
  const portfolio = await seedPlnPortfolio(api);
  const detail = (await getDetail(api, portfolio.id)) as PortfolioDto & {
    cash_balances?: { currency?: unknown; balance?: unknown }[];
  };
  expect(Array.isArray(detail.cash_balances), 'cash_balances[] on the portfolio').toBe(true);
  expect(detail.cash_balances).toHaveLength(1);
});

test('API: an operation can carry its own cash currency (ADR-0003 decision 2)', async ({ api }) => {
  test.fail(
    true,
    'Known gap: multi-currency cash (business ADR-0003) is not implemented; operations take no currency_id.'
  );
  const portfolio = await api.createPortfolio(uniqueName('USD cash'), 'PLN');
  const usd = await api.currency('USD');
  const created = await api.operation(portfolio.id, {
    operation_type: 'deposit',
    operation_date: daysAgo(5),
    amount: 1000,
    currency_id: usd.id,
  });
  // With per-currency cash the 1 000 USD stay a USD balance next to the PLN one.
  const detail = (await getDetail(api, portfolio.id)) as PortfolioDto & {
    cash_balances?: { balance: number }[];
  };
  expect(created.id).toBeGreaterThan(0);
  expect(detail.cash_balances?.[0]?.balance).toBe(1000);
});

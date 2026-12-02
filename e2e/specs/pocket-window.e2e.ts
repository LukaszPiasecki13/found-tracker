import { randomUUID } from 'node:crypto';
import type { Locator, Page, Response } from '@playwright/test';
import { API_URL, Api, PASSWORD, daysAgo, expect, pocketPath, test, uniqueName } from './fixtures';

// The portfolio window `/pockets/<name>`: the summary cards, the positions table and, below it,
// the "Wykresy" section with four cards: "Struktura inwestycji" (pie, by ticker or by asset
// class), "Zysk / Strata", "Wartość portfela vs Wpłaty netto" and "Drawdown (%)".
// The section asks `GET /portfolios/portfolio-vectors` for the five vectors the cards read, by
// name. Expected numbers come from a small independent model of the ledger fed with the stub
// market data (`stub/market_data.py`):
//   close(ticker, day) = base * (1 + 0.0005 * days since 2024-01-01), no close on weekends;
//   FX is constant (USD 1, EUR 1.1, PLN 0.25 USD per unit), so USD->PLN is 4.
// The return methodology is business ADR-0004 (daily TWR; an inflow counts from the start of
// its day).

// ---------------------------------------------------------------------------------------------
// Stub market data and calendar helpers
// ---------------------------------------------------------------------------------------------

const MS_PER_DAY = 86_400_000;
const BASE_PRICE: Record<string, number> = { AAPL: 180, 'CDR.WA': 120, SPY: 470 };
const QUOTE_CURRENCY: Record<string, string> = { AAPL: 'USD', 'CDR.WA': 'PLN', SPY: 'USD' };
const ASSET_CLASS: Record<string, string> = { AAPL: 'Stock', 'CDR.WA': 'Stock', SPY: 'ETF' };
const USD_PER_UNIT: Record<string, number> = { USD: 1, EUR: 1.1, PLN: 0.25 };
const CASH_SLICE = 'Gotówka';

const isoDay = (date: Date): string => date.toISOString().slice(0, 10);
const todayUtc = (): string => isoDay(new Date());
const shiftDay = (day: string, delta: number): string =>
  isoDay(new Date(Date.parse(day) + delta * MS_PER_DAY));
const dayDiff = (later: string, earlier: string): number =>
  Math.round((Date.parse(later) - Date.parse(earlier)) / MS_PER_DAY);
const isWeekend = (day: string): boolean => [0, 6].includes(new Date(Date.parse(day)).getUTCDay());
const lastTradingDay = (day: string): string => {
  let current = day;
  while (isWeekend(current)) current = shiftDay(current, -1);
  return current;
};
const dayAgo = (days: number): string => shiftDay(todayUtc(), -days);
/** The nearest weekday on or before `days` days ago, as a number of days. */
const weekdayAgo = (days: number): number => {
  let n = days;
  while (isWeekend(dayAgo(n))) n += 1;
  return n;
};
const warsawToday = (): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());

const quoteOf = (ticker: string): string => {
  const currency = QUOTE_CURRENCY[ticker];
  if (currency === undefined) throw new Error(`no stub currency for ${ticker}`);
  return currency;
};

/** Stub close of `ticker` on a trading day, rounded to 4 dp like the stub. */
const stubPrice = (ticker: string, day: string): number => {
  const base = BASE_PRICE[ticker];
  if (base === undefined) throw new Error(`no stub price for ${ticker}`);
  const days = dayDiff(day, '2024-01-01');
  return Math.round(((base * (2000 + days)) / 2000) * 10_000) / 10_000;
};
/** Last close on or before `day` (weekends carry the previous trading day). */
const close = (ticker: string, day: string): number => stubPrice(ticker, lastTradingDay(day));
const fxRate = (from: string, to: string): number => {
  const source = USD_PER_UNIT[from];
  const target = USD_PER_UNIT[to];
  if (source === undefined || target === undefined) throw new Error(`no stub rate ${from}/${to}`);
  return Math.round((source / target) * 1e8) / 1e8;
};

const plNumber = new Intl.NumberFormat('pl-PL', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const normalizeSpaces = (text: string): string => text.replace(/[\u00a0\u202f]/g, ' ');
const pl = (value: number): string => normalizeSpaces(plNumber.format(value));

// ---------------------------------------------------------------------------------------------
// Ledger model (deposits and buys in a PLN portfolio; enough for these tests)
// ---------------------------------------------------------------------------------------------

interface Leg {
  type: 'deposit' | 'buy';
  /** Days before today (UTC); the operation is booked at noon UTC. */
  ago: number;
  ticker?: string;
  quantity?: number;
  amount?: number;
  fee?: number;
}

/**
 * A deposit, then three buys in two currencies and two asset classes. The first buy has a
 * large fee, so the portfolio sits below its peak (a drawdown) for the whole range.
 */
const legs = (): Leg[] => [
  { type: 'deposit', ago: 40, amount: 20_000 },
  { type: 'buy', ago: weekdayAgo(30), ticker: 'CDR.WA', quantity: 10, fee: 200 },
  { type: 'buy', ago: weekdayAgo(20), ticker: 'AAPL', quantity: 3, fee: 5 },
  { type: 'buy', ago: weekdayAgo(10), ticker: 'SPY', quantity: 1, fee: 2 },
];

interface Model {
  dates: string[];
  netDeposits: number[];
  freeCash: number[];
  profit: number[];
  portfolioValue: number[];
  drawdown: number[];
}

const legPrice = (leg: Leg): number => close(leg.ticker ?? '', dayAgo(leg.ago));
const legFx = (leg: Leg): number => fxRate(quoteOf(leg.ticker ?? ''), 'PLN');

/**
 * The day whose close values `day`: the chart range ends on the Warsaw date, which is a day
 * ahead of UTC late in the evening, and the stored series hold the market still after today
 * (UTC) instead of asking the provider for a price of the future.
 */
const heldDay = (day: string): string => (day > todayUtc() ? todayUtc() : day);

/** Expected vectors of `legs` over `[start, end]` in PLN. */
function buildModel(source: Leg[], start: string, end: string): Model {
  const length = dayDiff(end, start) + 1;
  const dates = Array.from({ length }, (_, i) => shiftDay(start, i));
  const sorted = [...source].sort((a, b) => b.ago - a.ago);
  const netDeposits = new Array<number>(length).fill(0);
  const cost = new Array<number>(length).fill(0);
  const quantities: Record<string, number[]> = {};
  let deposited = 0;
  let spent = 0;
  const running: Record<string, number> = {};
  const bump = (target: number[], from: number, value: number) => {
    for (let i = from; i < length; i += 1) target[i] = value;
  };
  for (const leg of sorted) {
    const from = Math.max(0, dayDiff(dayAgo(leg.ago), start));
    if (leg.type === 'deposit') {
      deposited += leg.amount ?? 0;
    } else {
      spent += ((leg.quantity ?? 0) * legPrice(leg) + (leg.fee ?? 0)) * legFx(leg);
      const ticker = leg.ticker ?? '';
      running[ticker] = (running[ticker] ?? 0) + (leg.quantity ?? 0);
      const series = quantities[ticker] ?? new Array<number>(length).fill(0);
      quantities[ticker] = series;
      bump(series, from, running[ticker] ?? 0);
    }
    bump(netDeposits, from, deposited);
    bump(cost, from, spent);
  }
  const totalValue = dates.map((day, i) =>
    Object.entries(quantities).reduce(
      (sum, [ticker, series]) =>
        sum + (series[i] ?? 0) * close(ticker, heldDay(day)) * fxRate(quoteOf(ticker), 'PLN'),
      0
    )
  );
  const freeCash = netDeposits.map((value, i) => value - (cost[i] ?? 0));
  const portfolioValue = freeCash.map((value, i) => value + (totalValue[i] ?? 0));
  const profit = totalValue.map((value, i) => value - (cost[i] ?? 0));

  // ADR-0004: r = (V_end + outflow) / (V_begin + inflow) - 1; no capital at the start of the
  // day means a zero return. There are no withdrawals here.
  let index = 1;
  let peak = 0;
  const drawdown = portfolioValue.map((value, i) => {
    const previous = i === 0 ? 0 : (portfolioValue[i - 1] ?? 0);
    const inflow = (netDeposits[i] ?? 0) - (i === 0 ? 0 : (netDeposits[i - 1] ?? 0));
    const denominator = previous + inflow;
    index *= 1 + (denominator > 0 ? value / denominator - 1 : 0);
    peak = Math.max(peak, index);
    return (index / peak - 1) * 100;
  });
  return { dates, netDeposits, freeCash, profit, portfolioValue, drawdown };
}

// ---------------------------------------------------------------------------------------------
// Scenario and page helpers
// ---------------------------------------------------------------------------------------------

interface Scenario {
  name: string;
  start: string;
}

/** Creates a PLN portfolio holding `legs()`; the range covers the oldest leg to today. */
async function createScenario(api: Api): Promise<Scenario> {
  const name = uniqueName('Okno');
  const portfolio = await api.createPortfolio(name, 'PLN');
  const ordered = [...legs()].sort((a, b) => b.ago - a.ago);
  for (const leg of ordered) {
    const asset = leg.ticker ? await api.asset(leg.ticker) : undefined;
    await api.operation(portfolio.id, {
      operation_type: leg.type,
      operation_date: daysAgo(leg.ago),
      ...(asset ? { asset_id: asset.id, price: legPrice(leg), fx_rate: legFx(leg) } : {}),
      ...(leg.quantity === undefined ? {} : { quantity: leg.quantity }),
      ...(leg.amount === undefined ? {} : { amount: leg.amount }),
      ...(leg.fee === undefined ? {} : { fee: leg.fee }),
    });
  }
  return { name, start: dayAgo(Math.max(...legs().map((leg) => leg.ago))) };
}

/** The model over the range the window requests: first operation to Warsaw today. */
const windowModel = (scenario: Scenario): Model =>
  buildModel(legs(), scenario.start, warsawToday());

const VECTORS_URL = '/portfolios/portfolio-vectors';
const isVectorsResponse = (response: Response): boolean =>
  response.url().includes(VECTORS_URL) && response.request().method() === 'GET';

const CHART_TITLES = [
  'Struktura inwestycji',
  'Zysk / Strata',
  'Wartość portfela vs Wpłaty netto',
  'Drawdown (%)',
];
const LINE_TITLES = CHART_TITLES.slice(1);

const card = (page: Page, title: string): Locator =>
  page
    .locator('.MuiCard-root')
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) });

const legendNames = async (chart: Locator): Promise<string[]> =>
  (await chart.locator('.recharts-legend-item-text').allInnerTexts()).sort();

/** Hovers the plotted line of `chart` over point `index` of `count`; returns the tooltip text. */
async function hoverPoint(
  page: Page,
  chart: Locator,
  index: number,
  count: number
): Promise<string> {
  const svg = chart.getByRole('application');
  await svg.scrollIntoViewIfNeeded();
  // the screen x of the first and the last point of the line, from the path geometry
  const ends = await chart
    .locator('path.recharts-line-curve')
    .first()
    .evaluate((element) => {
      const path = element as unknown as SVGPathElement;
      const matrix = path.getScreenCTM();
      if (!matrix) throw new Error('the path is not rendered');
      const first = path.getPointAtLength(0);
      const last = path.getPointAtLength(path.getTotalLength());
      return { x0: first.x * matrix.a + matrix.e, x1: last.x * matrix.a + matrix.e };
    });
  const box = await svg.boundingBox();
  if (!box) throw new Error('the chart has no box');
  const x = ends.x0 + ((ends.x1 - ends.x0) * index) / (count - 1);
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.move(x, y, { steps: 4 });
  const tooltip = chart.locator('.recharts-tooltip-wrapper');
  await expect(tooltip).toBeVisible();
  return normalizeSpaces(await tooltip.innerText());
}

/** Waits until every card of the window is drawn (a line or a slice, no skeleton, no message). */
async function expectChartsDrawn(page: Page): Promise<void> {
  await expect(
    card(page, 'Struktura inwestycji').locator('path.recharts-sector').first()
  ).toBeVisible();
  for (const title of LINE_TITLES) {
    const path = card(page, title).locator('path.recharts-line-curve').first();
    await expect(path, title).toBeVisible();
    const d = (await path.getAttribute('d')) ?? '';
    expect(d.length, `${title}: the line has a path`).toBeGreaterThan(20);
    expect(d, `${title}: no NaN in the path`).not.toContain('NaN');
  }
}

/** The last day of every line card equals the model: the values a reader sees on hover. */
async function expectLastDayEqualsModel(page: Page, model: Model): Promise<void> {
  const count = model.dates.length;
  const last = count - 1;
  const profit = await hoverPoint(page, card(page, 'Zysk / Strata'), last, count);
  expect(profit).toContain(`Zysk / Strata : ${pl(model.profit[last] ?? NaN)} PLN`);

  const value = await hoverPoint(page, card(page, 'Wartość portfela vs Wpłaty netto'), last, count);
  expect(value).toContain(`Wartość portfela : ${pl(model.portfolioValue[last] ?? NaN)} PLN`);
  expect(value).toContain(`Wpłaty netto : ${pl(model.netDeposits[last] ?? NaN)} PLN`);

  const drawdown = await hoverPoint(page, card(page, 'Drawdown (%)'), last, count);
  expect(drawdown).toContain(`Drawdown : ${pl(model.drawdown[last] ?? NaN)}%`);
}

async function registerOtherUser(api: Api): Promise<Api> {
  const email = `e2e-other-${randomUUID()}@example.com`;
  const registered = await api.request.post(`${API_URL}/auth/register`, {
    data: { email, password: PASSWORD },
  });
  expect(registered.status(), await registered.text()).toBe(201);
  const login = await api.request.post(`${API_URL}/auth/login`, {
    data: { email, password: PASSWORD },
  });
  const tokens = (await login.json()) as { access: string };
  return new Api(api.request, tokens.access, email);
}

// ---------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------

test.describe('portfolio window /pockets/<name>', () => {
  test('shows the cards, the positions and the four charts below them, without errors', async ({
    api,
    appPage,
  }) => {
    const scenario = await createScenario(api);
    const vectorsResponse = appPage.waitForResponse(isVectorsResponse);
    await appPage.goto(pocketPath(scenario.name));

    // The request names the five vectors the cards read, over the whole history up to today.
    const response = await vectorsResponse;
    const query = new URL(response.url()).searchParams;
    expect(response.status()).toBe(200);
    expect(query.get('portfolioName')).toBe(scenario.name);
    expect(query.get('startDate')).toBe(scenario.start);
    expect(query.get('endDate')).toBe(warsawToday());
    expect(query.get('interval')).toBe('1d');
    expect(JSON.parse(query.get('vectors') ?? 'null')).toEqual([
      'pocket_value_vector',
      'net_deposits_vector',
      'profit_vector',
      'twr_index_vector',
      'drawdown_vector',
    ]);

    await expect(appPage.getByRole('heading', { level: 1, name: scenario.name })).toBeVisible();
    for (const label of [
      'Saldo gotówkowe',
      'Wartość pozycji',
      'Całkowita wartość',
      'Zysk/Strata',
    ]) {
      await expect(appPage.getByText(label, { exact: true })).toBeVisible();
    }

    const table = appPage.getByRole('table').first();
    for (const ticker of ['CDR.WA', 'AAPL', 'SPY']) {
      await expect(table).toContainText(ticker);
    }

    // The charts section comes after the positions table.
    const heading = appPage.getByRole('heading', { level: 2, name: 'Wykresy', exact: true });
    await expect(heading).toBeVisible();
    const tableBox = await table.boundingBox();
    const headingBox = await heading.boundingBox();
    expect(headingBox?.y ?? 0).toBeGreaterThan((tableBox?.y ?? 0) + (tableBox?.height ?? 0));

    for (const title of CHART_TITLES) {
      await expect(card(appPage, title), title).toBeVisible();
    }
    await expectChartsDrawn(appPage);
    await expect(appPage.getByText(/Błąd podczas ładowania/)).toHaveCount(0);
    await expect(appPage.getByText('Brak pozycji')).toHaveCount(0);
    await expect(appPage.getByText('Brak danych', { exact: true })).toHaveCount(0);
  });

  test('the vectors and the last day of every chart equal the ledger model', async ({
    api,
    appPage,
  }) => {
    const scenario = await createScenario(api);
    const model = windowModel(scenario);
    const vectorsResponse = appPage.waitForResponse(isVectorsResponse);
    await appPage.goto(pocketPath(scenario.name));
    const body = (await (await vectorsResponse).json()) as Record<string, (number | null)[]>;

    const expected: [string, number[]][] = [
      ['pocket_value_vector', model.portfolioValue],
      ['net_deposits_vector', model.netDeposits],
      ['profit_vector', model.profit],
      ['drawdown_vector', model.drawdown],
    ];
    for (const [key, want] of expected) {
      const got = body[key];
      expect(got?.length, `${key}: length`).toBe(want.length);
      want.forEach((value, i) => {
        expect(got?.[i] ?? NaN, `${key}[${i}]`).toBeCloseTo(value, 6);
      });
    }

    await expectChartsDrawn(appPage);
    await expectLastDayEqualsModel(appPage, model);
  });

  test('after a reload the charts show the same values', async ({ api, appPage }) => {
    const scenario = await createScenario(api);
    const model = windowModel(scenario);
    await appPage.goto(pocketPath(scenario.name));
    await expectChartsDrawn(appPage);
    await expectLastDayEqualsModel(appPage, model);
    const structureBefore = await legendNames(card(appPage, 'Struktura inwestycji'));

    await appPage.reload();
    await expect(appPage.getByRole('heading', { level: 1, name: scenario.name })).toBeVisible();
    await expectChartsDrawn(appPage);
    // The same numbers as the first time: either fetched again or restored from the saved answers.
    await expectLastDayEqualsModel(appPage, model);
    expect(await legendNames(card(appPage, 'Struktura inwestycji'))).toEqual(structureBefore);
    await expect(appPage.getByText(/Błąd podczas ładowania/)).toHaveCount(0);
  });

  test('the structure switches between tickers and asset classes, with cash as its own slice', async ({
    api,
    appPage,
  }) => {
    const scenario = await createScenario(api);
    await appPage.goto(pocketPath(scenario.name));
    const pie = card(appPage, 'Struktura inwestycji');
    const slices = pie.locator('path.recharts-sector');
    await expect(slices.first()).toBeVisible();

    const tickers = Object.keys(ASSET_CLASS);
    const classes = [...new Set(Object.values(ASSET_CLASS))];
    // The switch sits over the card's corner, next to the card in the DOM.
    const split = appPage.getByRole('group', { name: 'Podział struktury inwestycji' });
    const byTicker = split.getByRole('button', { name: 'Walor', exact: true });
    const byClass = split.getByRole('button', { name: 'Klasa aktywów', exact: true });

    await expect(byTicker).toHaveAttribute('aria-pressed', 'true');
    expect(await legendNames(pie)).toEqual([...tickers, CASH_SLICE].sort());
    await expect(slices).toHaveCount(tickers.length + 1);

    await byClass.click();
    await expect(byClass).toHaveAttribute('aria-pressed', 'true');
    await expect(slices).toHaveCount(classes.length + 1);
    expect(await legendNames(pie)).toEqual([...classes, CASH_SLICE].sort());

    await byTicker.click();
    await expect(slices).toHaveCount(tickers.length + 1);
    expect(await legendNames(pie)).toEqual([...tickers, CASH_SLICE].sort());
  });

  test('a portfolio without positions says "Brak pozycji" in the structure card', async ({
    api,
    appPage,
  }) => {
    const name = uniqueName('Pusty');
    await api.createPortfolio(name, 'PLN');
    await appPage.goto(pocketPath(name));

    await expect(card(appPage, 'Struktura inwestycji')).toContainText('Brak pozycji');
    for (const title of LINE_TITLES) {
      await expect(card(appPage, title), title).toContainText('Brak danych');
    }
  });

  test('an unknown portfolio is the "not found" page, and its vectors are 404 PORTFOLIO_NOT_FOUND', async ({
    api,
    appPage,
    consoleErrors,
  }) => {
    const missing = uniqueName('Nie ma takiego');
    await appPage.goto(pocketPath(missing));
    await expect(appPage.getByText(`Nie znaleziono portfela „${missing}”`)).toBeVisible();
    await expect(appPage.getByRole('heading', { name: 'Wykresy', exact: true })).toHaveCount(0);
    // The browser logs the 404 of the portfolio lookup; that is the case under test.
    consoleErrors.length = 0;

    const response = await api.raw(
      'get',
      `${VECTORS_URL}?${new URLSearchParams({
        portfolioName: missing,
        startDate: dayAgo(30),
        endDate: todayUtc(),
        interval: '1d',
      }).toString()}`
    );
    expect(response.status()).toBe(404);
    expect(await response.json()).toMatchObject({ code: 'PORTFOLIO_NOT_FOUND' });
  });

  test("another user's portfolio is not found in the window nor in the vectors", async ({
    api,
    appPage,
    consoleErrors,
  }) => {
    const scenario = await createScenario(api);
    const other = await registerOtherUser(api);

    // The other user asks for the vectors of a name only the owner has.
    const response = await other.raw(
      'get',
      `${VECTORS_URL}?${new URLSearchParams({
        portfolioName: scenario.name,
        startDate: scenario.start,
        endDate: todayUtc(),
        interval: '1d',
      }).toString()}`
    );
    expect(response.status()).toBe(404);
    expect(await response.json()).toMatchObject({ code: 'PORTFOLIO_NOT_FOUND' });

    // The owner still gets them.
    await appPage.goto(pocketPath(scenario.name));
    await expectChartsDrawn(appPage);
    consoleErrors.length = 0;
  });
});

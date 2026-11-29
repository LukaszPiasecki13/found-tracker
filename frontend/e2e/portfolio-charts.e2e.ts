import type { Locator, Page, Response } from '@playwright/test';
import { daysAgo, expect, test, uniqueName, type Api } from './fixtures';

// End-to-end tests of the portfolio charts: `GET /portfolios/portfolio-vectors` and the page
// `/pockets/<name>/charts`. Expected numbers come from an independent model of the ledger
// (see `buildModel`) fed with the stub market data (`backend/e2e/stub_market_data.py`):
//   close(ticker, day) = base * (1 + 0.0005 * days since 2024-01-01), no close on weekends;
//   FX is constant (USD 1, EUR 1.1, PLN 0.25 USD per unit).
// The return methodology is business ADR-0004 (daily TWR, Portfolio Performance convention:
// an inflow counts from the start of its day, an outflow from the end of it).

// ---------------------------------------------------------------------------------------------
// Stub market data and calendar helpers
// ---------------------------------------------------------------------------------------------

const MS_PER_DAY = 86_400_000;
const BASE_PRICE: Record<string, number> = {
  AAPL: 180,
  'CDR.WA': 120,
  'SAP.DE': 140,
  '^GSPC': 4700,
};
const QUOTE_CURRENCY: Record<string, string> = {
  AAPL: 'USD',
  'CDR.WA': 'PLN',
  'SAP.DE': 'EUR',
  '^GSPC': 'USD',
};
const USD_PER_UNIT: Record<string, number> = { USD: 1, EUR: 1.1, PLN: 0.25 };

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

// ---------------------------------------------------------------------------------------------
// Ledger model
// ---------------------------------------------------------------------------------------------

type LegType = 'deposit' | 'withdrawal' | 'buy' | 'sell' | 'dividend';

interface Leg {
  type: LegType;
  /** Days before today (UTC); the operation is booked at noon UTC. */
  ago: number;
  ticker?: string;
  quantity?: number;
  /** Trade price in the asset currency; defaults to the stub close of the day. */
  price?: number;
  amount?: number;
  fee?: number;
  /** Portfolio-currency units per asset-currency unit; defaults to the stub rate. */
  fxRate?: number;
}

type Series = (number | null)[];

interface Model {
  dates: string[];
  netDeposits: number[];
  transactionCost: number[];
  dividendIncome: number[];
  freeCash: number[];
  assets: Record<string, number[]>;
  totalValue: number[];
  profit: number[];
  portfolioValue: number[];
  twr: number[];
  drawdown: number[];
  /** Per-day flow of external money (deposits less withdrawals). */
  flows: number[];
}

const legPrice = (leg: Leg): number => {
  if (leg.price !== undefined) return leg.price;
  if (!leg.ticker) throw new Error('a trade needs a ticker');
  return close(leg.ticker, dayAgo(leg.ago));
};

const legFx = (leg: Leg, base: string): number => {
  if (leg.fxRate !== undefined) return leg.fxRate;
  if (!leg.ticker) return 1;
  return fxRate(QUOTE_CURRENCY[leg.ticker] ?? base, base);
};

const zeros = (length: number): number[] => new Array<number>(length).fill(0);

/** Expected vectors of `legs` over `[start, end]` in base currency `base`. */
function buildModel(legs: Leg[], base: string, start: string, end: string): Model {
  const length = dayDiff(end, start) + 1;
  const dates = Array.from({ length }, (_, i) => shiftDay(start, i));
  const sorted = [...legs].sort((a, b) => b.ago - a.ago);
  const netDeposits = zeros(length);
  const transactionCost = zeros(length);
  const dividendIncome = zeros(length);
  const quantities: Record<string, number[]> = {};
  let nd = 0;
  let tc = 0;
  let div = 0;
  const running: Record<string, number> = {};
  const bump = (target: number[], from: number, value: number) => {
    for (let i = from; i < length; i += 1) target[i] = value;
  };
  for (const leg of sorted) {
    const from = Math.max(0, dayDiff(dayAgo(leg.ago), start));
    const fee = leg.fee ?? 0;
    const fx = legFx(leg, base);
    if (leg.type === 'deposit' || leg.type === 'withdrawal') {
      nd += (leg.type === 'deposit' ? 1 : -1) * (leg.amount ?? 0);
      tc += fee;
    } else if (leg.type === 'buy') {
      tc += ((leg.quantity ?? 0) * legPrice(leg) + fee) * fx;
    } else if (leg.type === 'sell') {
      tc -= ((leg.quantity ?? 0) * legPrice(leg) - fee) * fx;
    } else {
      tc += fee * fx;
      div += (leg.amount ?? 0) * fx;
    }
    if (from < length) {
      bump(netDeposits, from, nd);
      bump(transactionCost, from, tc);
      bump(dividendIncome, from, div);
    }
    if ((leg.type === 'buy' || leg.type === 'sell') && leg.ticker) {
      const quantity =
        (running[leg.ticker] ?? 0) + (leg.type === 'buy' ? 1 : -1) * (leg.quantity ?? 0);
      running[leg.ticker] = quantity;
      const series = quantities[leg.ticker] ?? zeros(length);
      quantities[leg.ticker] = series;
      if (from < length) bump(series, from, quantity);
    }
  }
  for (const leg of sorted) {
    if (leg.ticker && !quantities[leg.ticker]) quantities[leg.ticker] = zeros(length);
  }
  const assets: Record<string, number[]> = {};
  for (const [ticker, series] of Object.entries(quantities)) {
    const rate = fxRate(QUOTE_CURRENCY[ticker] ?? base, base);
    assets[ticker] = series.map((quantity, i) => {
      const day = dates[i] ?? start;
      return quantity === 0 ? 0 : quantity * close(ticker, day) * rate;
    });
  }
  const totalValue = dates.map((_, i) =>
    Object.values(assets).reduce((sum, series) => sum + (series[i] ?? 0), 0)
  );
  const freeCash = dates.map(
    (_, i) => (netDeposits[i] ?? 0) - (transactionCost[i] ?? 0) + (dividendIncome[i] ?? 0)
  );
  const portfolioValue = dates.map((_, i) => (freeCash[i] ?? 0) + (totalValue[i] ?? 0));
  const profit = dates.map(
    (_, i) => (totalValue[i] ?? 0) - (transactionCost[i] ?? 0) + (dividendIncome[i] ?? 0)
  );
  const flows = netDeposits.map((value, i) => value - (i === 0 ? 0 : (netDeposits[i - 1] ?? 0)));

  // ADR-0004: r = (V_end + outflow) / (V_begin + inflow) - 1; no capital at the start of the
  // day means a zero return.
  const twr: number[] = [];
  let index = 1;
  portfolioValue.forEach((value, i) => {
    const previous = i === 0 ? 0 : (portfolioValue[i - 1] ?? 0);
    const flow = flows[i] ?? 0;
    const inflow = Math.max(flow, 0);
    const outflow = Math.max(-flow, 0);
    const denominator = previous + inflow;
    const dailyReturn = denominator > 0 ? (value + outflow) / denominator - 1 : 0;
    index *= 1 + dailyReturn;
    twr.push(index);
  });
  let peak = 0;
  const drawdown = twr.map((value) => {
    peak = Math.max(peak, value);
    return (value / peak - 1) * 100;
  });
  return {
    dates,
    netDeposits,
    transactionCost,
    dividendIncome,
    freeCash,
    assets,
    totalValue,
    profit,
    portfolioValue,
    twr,
    drawdown,
    flows,
  };
}

// ---------------------------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------------------------

type VectorsBody = Record<string, unknown>;

const VECTOR_KEYS = [
  'assets',
  'asset_classes',
  'net_deposits_vector',
  'transaction_cost_vector',
  'profit_vector',
  'dividend_income_vector',
  'free_cash_vector',
  'pocket_value_vector',
  'portfolio_value_vector',
  'twr_index_vector',
  'drawdown_vector',
  'xirr_vector',
  'benchmarks',
];

function seriesOf(body: VectorsBody, key: string): Series {
  const value = body[key];
  if (!Array.isArray(value)) throw new Error(`${key} is not a series: ${JSON.stringify(value)}`);
  return value as Series; // an array of number | null by the response contract
}

function namedSeriesOf(body: VectorsBody, key: string): Record<string, Series> {
  const value = body[key];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${key} is not a map of series: ${JSON.stringify(value)}`);
  }
  return value as Record<string, Series>; // a map of ticker -> series by the response contract
}

const datesOf = (body: VectorsBody): string[] =>
  (body.date as string[]).map((value) => value.slice(0, 10)); // ISO timestamps at midnight

interface Scenario {
  name: string;
  portfolioId: number;
  start: string;
  end: string;
}

/** Creates a portfolio holding `legs`; the range covers the oldest leg to today. */
async function createScenario(
  api: Api,
  legs: Leg[],
  options: { currency?: string; prefix?: string } = {}
): Promise<Scenario> {
  const currency = options.currency ?? 'PLN';
  const name = uniqueName(options.prefix ?? 'Charts');
  const portfolio = await api.createPortfolio(name, currency);
  const assetIds = new Map<string, number>();
  const ordered = [...legs].sort((a, b) => b.ago - a.ago);
  for (const leg of ordered) {
    let assetId: number | undefined;
    if (leg.ticker) {
      assetId = assetIds.get(leg.ticker);
      if (assetId === undefined) {
        assetId = (await api.asset(leg.ticker)).id;
        assetIds.set(leg.ticker, assetId);
      }
    }
    await api.operation(portfolio.id, {
      operation_type: leg.type,
      operation_date: daysAgo(leg.ago),
      ...(assetId === undefined ? {} : { asset_id: assetId }),
      ...(leg.quantity === undefined ? {} : { quantity: leg.quantity }),
      ...(leg.type === 'buy' || leg.type === 'sell' ? { price: legPrice(leg) } : {}),
      ...(leg.amount === undefined ? {} : { amount: leg.amount }),
      ...(leg.fee === undefined ? {} : { fee: leg.fee }),
      ...(leg.ticker ? { fx_rate: legFx(leg, currency) } : {}),
    });
  }
  const oldest = Math.max(...legs.map((leg) => leg.ago));
  return { name, portfolioId: portfolio.id, start: dayAgo(oldest), end: todayUtc() };
}

async function fetchVectors(
  api: Api,
  scenario: Pick<Scenario, 'name'>,
  start: string,
  end: string,
  vectors?: string[],
  extra: Record<string, string> = {}
): Promise<VectorsBody> {
  return api.get<VectorsBody>('/portfolios/portfolio-vectors', {
    portfolioName: scenario.name,
    startDate: start,
    endDate: end,
    interval: '1d',
    ...(vectors ? { vectors: JSON.stringify(vectors) } : {}),
    ...extra,
  });
}

interface ErrorBody {
  detail?: unknown;
  code?: string;
}

async function rawVectors(
  api: Api,
  query: Record<string, string>
): Promise<{ status: number; body: ErrorBody & VectorsBody }> {
  const search = new URLSearchParams(query).toString();
  const response = await api.raw('get', `/portfolios/portfolio-vectors?${search}`);
  return { status: response.status(), body: (await response.json()) as ErrorBody & VectorsBody };
}

const NEAR = 1e-9;

/** Fails with the first mismatching days (date, actual, expected) instead of a huge diff. */
function expectSeries(actual: Series, expected: number[], dates: string[], label: string): void {
  expect(actual.length, `${label}: length`).toBe(expected.length);
  const mismatches: string[] = [];
  expected.forEach((want, i) => {
    const got = actual[i];
    const tolerance = NEAR * Math.max(1, Math.abs(want));
    if (got === null || got === undefined || Math.abs(got - want) > tolerance) {
      mismatches.push(`${dates[i] ?? i}: got ${String(got)}, want ${want}`);
    }
  });
  expect(mismatches.slice(0, 6), `${label}: ${mismatches.length} mismatching days`).toEqual([]);
}

// ---------------------------------------------------------------------------------------------
// The main scenario: two deposits, two buys in different currencies, dividend, partial sell,
// withdrawal. Every trade is booked on a weekday at that day's stub close.
// ---------------------------------------------------------------------------------------------

const mainLegs = (): Leg[] => [
  { type: 'deposit', ago: 60, amount: 20_000 },
  { type: 'buy', ago: weekdayAgo(45), ticker: 'CDR.WA', quantity: 10, fee: 5 },
  { type: 'buy', ago: weekdayAgo(35), ticker: 'AAPL', quantity: 5, fee: 2 },
  { type: 'deposit', ago: weekdayAgo(28), amount: 5_000 },
  { type: 'dividend', ago: weekdayAgo(22), ticker: 'AAPL', amount: 3, fee: 0.5 },
  { type: 'sell', ago: weekdayAgo(18), ticker: 'CDR.WA', quantity: 4, fee: 3 },
  { type: 'withdrawal', ago: 10, amount: 2_000 },
];

// ---------------------------------------------------------------------------------------------
// API tests
// ---------------------------------------------------------------------------------------------

test.describe('portfolio-vectors API', () => {
  test('returns the daily date axis and every vector when none is requested', async ({ api }) => {
    const scenario = await createScenario(api, mainLegs());
    const body = await fetchVectors(api, scenario, scenario.start, scenario.end);

    expect(Object.keys(body).sort()).toEqual(['date', ...VECTOR_KEYS].sort());
    const dates = datesOf(body);
    expect(dates).toHaveLength(61);
    expect(dates[0]).toBe(scenario.start);
    expect(dates.at(-1)).toBe(todayUtc());
    dates.forEach((day, i) => expect(day).toBe(shiftDay(scenario.start, i)));
    expect((body.date as string[])[0]).toBe(`${scenario.start}T00:00:00`);
    for (const key of VECTOR_KEYS.filter(
      (k) => !['assets', 'asset_classes', 'benchmarks'].includes(k)
    )) {
      expect(seriesOf(body, key), key).toHaveLength(61);
    }
    expect(Object.keys(namedSeriesOf(body, 'assets')).sort()).toEqual(['AAPL', 'CDR.WA']);
    expect(Object.keys(namedSeriesOf(body, 'asset_classes'))).toEqual(['Stock']);
    expect(namedSeriesOf(body, 'benchmarks')).toEqual({});
  });

  test('only the requested vectors (and the date axis) come back', async ({ api }) => {
    const scenario = await createScenario(api, mainLegs());
    const body = await fetchVectors(api, scenario, scenario.start, scenario.end, [
      'free_cash_vector',
      'profit_vector',
    ]);
    expect(Object.keys(body).sort()).toEqual(['date', 'free_cash_vector', 'profit_vector']);
  });

  test('cash vectors follow the ledger: net deposits, costs, dividends, free cash', async ({
    api,
  }) => {
    const scenario = await createScenario(api, mainLegs());
    const body = await fetchVectors(api, scenario, scenario.start, scenario.end);
    const model = buildModel(mainLegs(), 'PLN', scenario.start, scenario.end);

    expectSeries(
      seriesOf(body, 'net_deposits_vector'),
      model.netDeposits,
      model.dates,
      'net deposits'
    );
    expectSeries(
      seriesOf(body, 'transaction_cost_vector'),
      model.transactionCost,
      model.dates,
      'transaction cost'
    );
    expectSeries(
      seriesOf(body, 'dividend_income_vector'),
      model.dividendIncome,
      model.dates,
      'dividend income'
    );
    expectSeries(seriesOf(body, 'free_cash_vector'), model.freeCash, model.dates, 'free cash');
    // hand-checked end state: deposits 25000 - 2000, dividend 3 USD * 4
    expect(seriesOf(body, 'net_deposits_vector').at(-1)).toBe(23_000);
    expect(seriesOf(body, 'dividend_income_vector').at(-1)).toBe(12);
    expect(seriesOf(body, 'dividend_income_vector')[0]).toBe(0);
  });

  test('asset values are quantity x last close x FX rate in the portfolio currency', async ({
    api,
  }) => {
    const scenario = await createScenario(api, mainLegs());
    const body = await fetchVectors(api, scenario, scenario.start, scenario.end);
    const model = buildModel(mainLegs(), 'PLN', scenario.start, scenario.end);
    const assets = namedSeriesOf(body, 'assets');

    for (const [ticker, expected] of Object.entries(model.assets)) {
      expectSeries(assets[ticker] ?? [], expected, model.dates, `value of ${ticker}`);
    }
    // the only asset class of both tickers is the sum of the assets
    const stock = namedSeriesOf(body, 'asset_classes').Stock ?? [];
    expectSeries(stock, model.totalValue, model.dates, 'asset class Stock');
    // hand-checked last day: 6 CDR.WA and 5 AAPL (USD -> PLN 4)
    const last = scenario.end;
    expect(assets['CDR.WA']?.at(-1)).toBeCloseTo(6 * close('CDR.WA', last), 6);
    expect(assets.AAPL?.at(-1)).toBeCloseTo(5 * close('AAPL', last) * 4, 6);
  });

  test('portfolio value and profit are consistent, pocket_value_vector is an alias', async ({
    api,
  }) => {
    const scenario = await createScenario(api, mainLegs());
    const body = await fetchVectors(api, scenario, scenario.start, scenario.end);
    const model = buildModel(mainLegs(), 'PLN', scenario.start, scenario.end);

    expectSeries(
      seriesOf(body, 'portfolio_value_vector'),
      model.portfolioValue,
      model.dates,
      'value'
    );
    expect(seriesOf(body, 'pocket_value_vector')).toEqual(seriesOf(body, 'portfolio_value_vector'));
    expectSeries(seriesOf(body, 'profit_vector'), model.profit, model.dates, 'profit');
  });

  test('first and last point: the deposit day and today', async ({ api }) => {
    const scenario = await createScenario(api, mainLegs());
    const body = await fetchVectors(api, scenario, scenario.start, scenario.end);
    const value = seriesOf(body, 'portfolio_value_vector');
    const profit = seriesOf(body, 'profit_vector');

    expect(value[0]).toBe(20_000);
    expect(profit[0]).toBe(0);
    expect(seriesOf(body, 'free_cash_vector')[0]).toBe(20_000);
    expect(seriesOf(body, 'twr_index_vector')[0]).toBe(1);
    expect(seriesOf(body, 'drawdown_vector')[0]).toBe(0);

    // today, by hand: cash = 20000 + 5000 - 2000 + 12 - costs, plus the holdings
    const today = scenario.end;
    const cdrBuy = close('CDR.WA', dayAgo(weekdayAgo(45)));
    const aaplBuy = close('AAPL', dayAgo(weekdayAgo(35)));
    const cdrSell = close('CDR.WA', dayAgo(weekdayAgo(18)));
    const costs = 10 * cdrBuy + 5 + (5 * aaplBuy + 2) * 4 + 0.5 * 4 - (4 * cdrSell - 3);
    const cash = 20_000 + 5_000 - 2_000 + 12 - costs;
    const holdings = 6 * close('CDR.WA', today) + 5 * close('AAPL', today) * 4;
    expect(value.at(-1)).toBeCloseTo(cash + holdings, 6);
    expect(profit.at(-1)).toBeCloseTo(holdings - costs + 12, 6);
  });

  test('weekends carry the last Friday close', async ({ api }) => {
    const scenario = await createScenario(api, mainLegs());
    const body = await fetchVectors(api, scenario, scenario.start, scenario.end, ['assets']);
    const assets = namedSeriesOf(body, 'assets');
    const dates = datesOf(body);
    // a Saturday and a Sunday after both buys and before the sell
    const saturday = dates.findIndex(
      (day) => new Date(Date.parse(day)).getUTCDay() === 6 && dayDiff(day, scenario.start) > 32
    );
    expect(saturday).toBeGreaterThan(0);
    const friday = (assets['CDR.WA'] ?? [])[saturday - 1];
    expect(friday).not.toBeNull();
    for (const offset of [0, 1]) {
      expect((assets['CDR.WA'] ?? [])[saturday + offset]).toBe(friday);
      expect((assets.AAPL ?? [])[saturday + offset]).toBe((assets.AAPL ?? [])[saturday - 1]);
    }
    const saturdayDay = dates[saturday] ?? '';
    const fridayDay = shiftDay(saturdayDay, -1);
    const held = dayDiff(fridayDay, dayAgo(weekdayAgo(18))) < 0 ? 10 : 6;
    expect(friday).toBeCloseTo(held * stubPrice('CDR.WA', fridayDay), 6);
  });

  test('twr_index_vector follows ADR-0004 when money flows into a held position', async ({
    api,
  }) => {
    const scenario = await createScenario(api, mainLegs());
    const body = await fetchVectors(api, scenario, scenario.start, scenario.end);
    const model = buildModel(mainLegs(), 'PLN', scenario.start, scenario.end);

    expectSeries(seriesOf(body, 'twr_index_vector'), model.twr, model.dates, 'twr index');
    expectSeries(seriesOf(body, 'drawdown_vector'), model.drawdown, model.dates, 'drawdown');
  });

  test('twr is not moved by a withdrawal alone (outflow counts at the end of the day)', async ({
    api,
  }) => {
    const legs: Leg[] = [
      { type: 'deposit', ago: 50, amount: 10_000 },
      { type: 'buy', ago: weekdayAgo(40), ticker: 'CDR.WA', quantity: 20 },
      { type: 'withdrawal', ago: weekdayAgo(15), amount: 1_000 },
    ];
    const scenario = await createScenario(api, legs);
    const body = await fetchVectors(api, scenario, scenario.start, scenario.end);
    const model = buildModel(legs, 'PLN', scenario.start, scenario.end);
    expectSeries(seriesOf(body, 'twr_index_vector'), model.twr, model.dates, 'twr index');
  });

  test('a cash-only portfolio has a flat index and no drawdown whatever the flows', async ({
    api,
  }) => {
    const legs: Leg[] = [
      { type: 'deposit', ago: 30, amount: 1_000 },
      { type: 'deposit', ago: 20, amount: 4_000 },
      { type: 'withdrawal', ago: 10, amount: 2_500 },
    ];
    const scenario = await createScenario(api, legs);
    const body = await fetchVectors(api, scenario, scenario.start, scenario.end);
    expect(new Set(seriesOf(body, 'twr_index_vector'))).toEqual(new Set([1]));
    expect(new Set(seriesOf(body, 'drawdown_vector'))).toEqual(new Set([0]));
    expect(seriesOf(body, 'profit_vector').every((v) => v === 0)).toBe(true);
    expect(seriesOf(body, 'portfolio_value_vector').at(-1)).toBe(2_500);
    expect(namedSeriesOf(body, 'assets')).toEqual({});
  });

  test('xirr_vector is empty for the first 91 days after the first flow, then annualised', async ({
    api,
  }) => {
    const legs: Leg[] = [
      { type: 'deposit', ago: 130, amount: 10_000 },
      { type: 'buy', ago: weekdayAgo(120), ticker: 'CDR.WA', quantity: 30 },
    ];
    const scenario = await createScenario(api, legs);
    const body = await fetchVectors(api, scenario, scenario.start, scenario.end, [
      'xirr_vector',
      'portfolio_value_vector',
    ]);
    const xirr = seriesOf(body, 'xirr_vector');
    const value = seriesOf(body, 'portfolio_value_vector');
    expect(xirr).toHaveLength(131);
    expect(xirr.slice(0, 91).every((v) => v === null)).toBe(true);
    expect(xirr[91]).not.toBeNull();
    // one flow: the rate that grows the deposit to the value after `days` days
    for (const i of [91, 100, 130]) {
      const grown = (value[i] ?? 0) / 10_000;
      const annual = (Math.pow(grown, 365 / i) - 1) * 100;
      expect(xirr[i], `xirr on day ${i}`).toBeCloseTo(annual, 5);
    }
  });

  test('a range starting after the first operation matches the tail of the full range', async ({
    api,
  }) => {
    const scenario = await createScenario(api, mainLegs());
    const full = await fetchVectors(api, scenario, scenario.start, scenario.end);
    // a Monday-to-Friday start well after the buys
    const startAgo = weekdayAgo(25);
    const start = dayAgo(startAgo);
    const tail = await fetchVectors(api, scenario, start, scenario.end);
    const offset = dayDiff(start, scenario.start);
    const dates = datesOf(tail);
    expect(dates).toHaveLength(startAgo + 1);
    expect(dates[0]).toBe(start);
    for (const key of ['portfolio_value_vector', 'net_deposits_vector', 'free_cash_vector']) {
      expectSeries(seriesOf(tail, key), seriesOf(full, key).slice(offset) as number[], dates, key);
    }
    expect(seriesOf(tail, 'twr_index_vector')[0]).toBe(1);
  });

  test('a range starting on a weekend still values holdings at the previous Friday close', async ({
    api,
  }) => {
    const scenario = await createScenario(api, mainLegs());
    let saturdayAgo = 24;
    while (new Date(Date.parse(dayAgo(saturdayAgo))).getUTCDay() !== 6) saturdayAgo += 1;
    const start = dayAgo(saturdayAgo);
    const body = await fetchVectors(api, scenario, start, scenario.end, ['assets']);
    const assets = namedSeriesOf(body, 'assets');
    // 10 CDR.WA are held that Saturday (the partial sell is later): Friday's close, not Monday's
    const held = dayDiff(start, dayAgo(weekdayAgo(18))) < 0 ? 10 : 6;
    expect((assets['CDR.WA'] ?? [])[0]).toBeCloseTo(
      held * stubPrice('CDR.WA', shiftDay(start, -1)),
      6
    );
    expect((assets.AAPL ?? [])[0]).toBeCloseTo(5 * stubPrice('AAPL', shiftDay(start, -1)) * 4, 6);
  });

  test('a range starting before the first operation is flat zero until it', async ({ api }) => {
    const scenario = await createScenario(api, mainLegs());
    const start = shiftDay(scenario.start, -30);
    const body = await fetchVectors(api, scenario, start, scenario.end);
    const dates = datesOf(body);
    expect(dates).toHaveLength(91);
    const model = buildModel(mainLegs(), 'PLN', start, scenario.end);
    for (const [key, expected] of [
      ['portfolio_value_vector', model.portfolioValue],
      ['net_deposits_vector', model.netDeposits],
    ] as const) {
      expectSeries(seriesOf(body, key), expected, model.dates, key);
    }
    expect(
      seriesOf(body, 'portfolio_value_vector')
        .slice(0, 30)
        .every((v) => v === 0)
    ).toBe(true);
    expect(
      seriesOf(body, 'twr_index_vector')
        .slice(0, 31)
        .every((v) => v === 1)
    ).toBe(true);
  });

  test('a range ending on a past weekday values that day at its own close, not at the current price', async ({
    api,
  }) => {
    const scenario = await createScenario(api, mainLegs());
    const end = dayAgo(weekdayAgo(8));
    const body = await fetchVectors(api, scenario, scenario.start, end);
    const model = buildModel(mainLegs(), 'PLN', scenario.start, end);
    const assets = namedSeriesOf(body, 'assets');
    for (const [ticker, expected] of Object.entries(model.assets)) {
      expectSeries(assets[ticker] ?? [], expected, model.dates, `value of ${ticker}`);
    }
    expectSeries(
      seriesOf(body, 'portfolio_value_vector'),
      model.portfolioValue,
      model.dates,
      'value'
    );
  });

  test('a single-day range on a weekend carries the last close', async ({ api }) => {
    const scenario = await createScenario(api, mainLegs());
    let saturdayAgo = 20;
    while (new Date(Date.parse(dayAgo(saturdayAgo))).getUTCDay() !== 6) saturdayAgo += 1;
    const day = dayAgo(saturdayAgo);
    const response = await rawVectors(api, {
      portfolioName: scenario.name,
      startDate: day,
      endDate: day,
      interval: '1d',
      vectors: '["portfolio_value_vector"]',
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const model = buildModel(mainLegs(), 'PLN', day, day);
    expectSeries(
      seriesOf(response.body, 'portfolio_value_vector'),
      model.portfolioValue,
      model.dates,
      'value'
    );
  });

  test('a single-day range returns one point', async ({ api }) => {
    const scenario = await createScenario(api, mainLegs());
    const day = dayAgo(weekdayAgo(12));
    const body = await fetchVectors(api, scenario, day, day, ['portfolio_value_vector', 'assets']);
    expect(datesOf(body)).toEqual([day]);
    const model = buildModel(mainLegs(), 'PLN', day, day);
    expectSeries(
      seriesOf(body, 'portfolio_value_vector'),
      model.portfolioValue,
      model.dates,
      'value'
    );
  });

  test('a range ending in the future does not invent data after today', async ({ api }) => {
    test.fail(
      true,
      'Open (B): a future endDate is accepted and flat-carried from today; clamp it or reject it with a code.'
    );
    const scenario = await createScenario(api, mainLegs());
    const future = shiftDay(todayUtc(), 5);
    const response = await rawVectors(api, {
      portfolioName: scenario.name,
      startDate: scenario.start,
      endDate: future,
      interval: '1d',
      vectors: '["portfolio_value_vector"]',
    });
    // either rejected with a code or cut off at today; never five flat made-up days
    if (response.status === 200) {
      expect(datesOf(response.body).at(-1)).toBe(todayUtc());
    } else {
      expect(response.status).toBe(400);
      expect(response.body.code).toBeTruthy();
    }
  });

  test('rejects intervals other than daily with UNSUPPORTED_INTERVAL', async ({ api }) => {
    const scenario = await createScenario(api, mainLegs());
    for (const interval of ['1w', '1wk', '1mo', '1m', '1h', 'weekly', 'monthly']) {
      const response = await rawVectors(api, {
        portfolioName: scenario.name,
        startDate: scenario.start,
        endDate: scenario.end,
        interval,
      });
      expect(response.status, interval).toBe(400);
      expect(response.body.code, interval).toBe('UNSUPPORTED_INTERVAL');
    }
  });

  test('rejects startDate after endDate with INVALID_DATE_RANGE', async ({ api }) => {
    const scenario = await createScenario(api, mainLegs());
    const response = await rawVectors(api, {
      portfolioName: scenario.name,
      startDate: scenario.end,
      endDate: scenario.start,
      interval: '1d',
    });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('INVALID_DATE_RANGE');
  });

  test('rejects a range longer than ten years with INVALID_DATE_RANGE', async ({ api }) => {
    const scenario = await createScenario(api, mainLegs());
    const response = await rawVectors(api, {
      portfolioName: scenario.name,
      startDate: '2010-01-01',
      endDate: scenario.end,
      interval: '1d',
    });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('INVALID_DATE_RANGE');
  });

  test('rejects malformed or missing dates with INVALID_DATE', async ({ api }) => {
    const scenario = await createScenario(api, mainLegs());
    const cases: Record<string, string>[] = [
      { startDate: '31-10-2026', endDate: scenario.end },
      { startDate: scenario.start, endDate: 'tomorrow' },
      { startDate: '2026-02-30', endDate: scenario.end },
      { endDate: scenario.end },
      { startDate: scenario.start },
    ];
    for (const dates of cases) {
      const response = await rawVectors(api, {
        portfolioName: scenario.name,
        interval: '1d',
        ...dates,
      });
      expect(response.status, JSON.stringify(dates)).toBe(400);
      expect(response.body.code, JSON.stringify(dates)).toBe('INVALID_DATE');
    }
  });

  test('rejects a vectors parameter that is not a JSON list with INVALID_VECTORS', async ({
    api,
  }) => {
    const scenario = await createScenario(api, mainLegs());
    for (const vectors of ['profit_vector', '{"a":1}', '"profit_vector"']) {
      const response = await rawVectors(api, {
        portfolioName: scenario.name,
        startDate: scenario.start,
        endDate: scenario.end,
        interval: '1d',
        vectors,
      });
      expect(response.status, vectors).toBe(400);
      expect(response.body.code, vectors).toBe('INVALID_VECTORS');
    }
  });

  test('rejects an unknown vector name with a code instead of silently dropping it', async ({
    api,
  }) => {
    test.fail(
      true,
      'Open (B): MetricsService skips an unknown vector name silently; INVALID_VECTORS would be clearer.'
    );
    const scenario = await createScenario(api, mainLegs());
    const response = await rawVectors(api, {
      portfolioName: scenario.name,
      startDate: scenario.start,
      endDate: scenario.end,
      interval: '1d',
      vectors: '["profit_vector","no_such_vector"]',
    });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('INVALID_VECTORS');
  });

  test('an unknown portfolio name is a 404 PORTFOLIO_NOT_FOUND, not an empty chart', async ({
    api,
  }) => {
    test.fail(
      true,
      'Open (B): an unknown portfolio name returns 200 {} like an empty one (MetricsService has no portfolio lookup).'
    );
    await createScenario(api, mainLegs());
    const response = await rawVectors(api, {
      portfolioName: 'No such portfolio',
      startDate: dayAgo(30),
      endDate: todayUtc(),
      interval: '1d',
    });
    expect(response.status).toBe(404);
    expect(response.body.code).toBe('PORTFOLIO_NOT_FOUND');
  });

  test('a portfolio without operations returns an empty object', async ({ api }) => {
    const name = uniqueName('Empty');
    await api.createPortfolio(name);
    const response = await rawVectors(api, {
      portfolioName: name,
      startDate: dayAgo(30),
      endDate: todayUtc(),
      interval: '1d',
    });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({});
  });

  test('a portfolio in EUR values PLN and USD assets at the stub rates', async ({ api }) => {
    const legs: Leg[] = [
      { type: 'deposit', ago: 50, amount: 10_000 },
      { type: 'buy', ago: weekdayAgo(40), ticker: 'SAP.DE', quantity: 10, fee: 4 },
      { type: 'buy', ago: weekdayAgo(30), ticker: 'CDR.WA', quantity: 20, fee: 6 },
      { type: 'buy', ago: weekdayAgo(25), ticker: 'AAPL', quantity: 3, fee: 1 },
      { type: 'sell', ago: weekdayAgo(12), ticker: 'CDR.WA', quantity: 5, fee: 2 },
    ];
    const scenario = await createScenario(api, legs, { currency: 'EUR' });
    const body = await fetchVectors(api, scenario, scenario.start, scenario.end);
    const model = buildModel(legs, 'EUR', scenario.start, scenario.end);

    const assets = namedSeriesOf(body, 'assets');
    for (const [ticker, expected] of Object.entries(model.assets)) {
      expectSeries(assets[ticker] ?? [], expected, model.dates, `value of ${ticker} in EUR`);
    }
    expectSeries(
      seriesOf(body, 'transaction_cost_vector'),
      model.transactionCost,
      model.dates,
      'costs'
    );
    expectSeries(
      seriesOf(body, 'portfolio_value_vector'),
      model.portfolioValue,
      model.dates,
      'value'
    );
    expectSeries(seriesOf(body, 'twr_index_vector'), model.twr, model.dates, 'twr');
    // hand-checked: SAP.DE is already in EUR, 15 CDR.WA at PLN->EUR 0.22727273
    const last = scenario.end;
    expect(assets['SAP.DE']?.at(-1)).toBeCloseTo(10 * close('SAP.DE', last), 6);
    expect(assets['CDR.WA']?.at(-1)).toBeCloseTo(15 * close('CDR.WA', last) * 0.22727273, 6);
    expect(assets.AAPL?.at(-1)).toBeCloseTo(3 * close('AAPL', last) * 0.90909091, 6);
  });
});

// ---------------------------------------------------------------------------------------------
// Benchmarks (business ADR-0008): index assets rebased to 1.0 at the range start.
// The benchmark assets are created by an application job that is not running in the suite,
// so the test registers `^GSPC` itself and lets a holder portfolio pull its price history.
// ---------------------------------------------------------------------------------------------

interface IndexAsset {
  id: number;
  ticker: string;
  asset_type: string;
}

interface StoredPrice {
  day: string;
  close: number;
  source: string;
}

async function ensureIndexAsset(api: Api): Promise<IndexAsset> {
  const find = async () =>
    (await api.get<IndexAsset[]>('/assets/')).find((asset) => asset.ticker === '^GSPC');
  const existing = await find();
  if (existing) return existing;
  const [currencies, classes] = await Promise.all([
    api.get<{ id: number; code: string }[]>('/assets/currencies'),
    api.get<{ id: number; name: string }[]>('/assets/asset-classes'),
  ]);
  const usd = currencies.find((currency) => currency.code === 'USD');
  const assetClass = classes.find((item) => item.name === 'Stock') ?? classes[0];
  if (!usd || !assetClass) throw new Error('USD or an asset class is not seeded');
  // today's price equals the stub's, so registering the index never skews its history
  const response = await api.raw('post', '/assets/', {
    ticker: '^GSPC',
    name: 'S&P 500',
    asset_class_id: assetClass.id,
    currency_id: usd.id,
    current_price: close('^GSPC', todayUtc()),
    asset_type: 'index',
  });
  if (response.status() !== 201) {
    const raced = await find(); // another worker registered it first
    if (raced) return raced;
    throw new Error(`cannot register ^GSPC: ${await response.text()}`);
  }
  return (await response.json()) as IndexAsset; // the created asset
}

/** Index scenario: a PLN or EUR portfolio plus the stored history of ^GSPC for its range. */
async function benchmarkScenario(
  api: Api,
  currency: string
): Promise<{ scenario: Scenario; stored: StoredPrice[] }> {
  const index = await ensureIndexAsset(api);
  expect(index.asset_type, '^GSPC must be an index asset to act as a benchmark').toBe('index');
  const legs: Leg[] = [
    { type: 'deposit', ago: 45, amount: 100_000 },
    { type: 'buy', ago: weekdayAgo(30), ticker: 'CDR.WA', quantity: 10 },
  ];
  const scenario = await createScenario(api, legs, { currency });
  // a holder portfolio makes the app backfill the closes of ^GSPC for this range
  const holder = await createScenario(
    api,
    [
      { type: 'deposit', ago: 45, amount: 1_000_000 },
      { type: 'buy', ago: weekdayAgo(40), ticker: '^GSPC', quantity: 1 },
    ],
    { prefix: 'Holder' }
  );
  await fetchVectors(api, holder, scenario.start, scenario.end, ['assets']);
  const prices = await api.get<{ items: StoredPrice[] }>(`/assets/${index.id}/prices`, {
    from: scenario.start,
    to: scenario.end,
  });
  return { scenario, stored: prices.items };
}

/** The benchmark as the spec asks: stored closes, gaps carried, rebased to 1.0 at the start. */
function expectedBenchmark(stored: StoredPrice[], start: string, end: string): number[] {
  const closes = new Map(stored.map((item) => [item.day, item.close]));
  const days = Array.from({ length: dayDiff(end, start) + 1 }, (_, i) => shiftDay(start, i));
  const filled: (number | null)[] = [];
  let last: number | null = null;
  for (const day of days) {
    last = closes.get(day) ?? last;
    filled.push(last);
  }
  const first = filled.find((value) => value !== null) ?? 1;
  return filled.map((value) => (value ?? first) / first);
}

test.describe('benchmarks', () => {
  test('the stored history of the index comes from the stub market data', async ({ api }) => {
    const { stored } = await benchmarkScenario(api, 'PLN');
    const provided = stored.filter((item) => item.source !== 'manual');
    expect(provided.length).toBeGreaterThan(20);
    for (const item of provided) {
      // The day's refresh stores the current quote under today, even on a weekend, where it
      // is the last trading day's close.
      expect(item.close, item.day).toBeCloseTo(close('^GSPC', item.day), 4);
    }
  });

  test('the benchmark starts at exactly 1.0 (ADR-0008: rebased to 1.0 at the range start)', async ({
    api,
  }) => {
    const { scenario } = await benchmarkScenario(api, 'PLN');
    const body = await fetchVectors(api, scenario, scenario.start, scenario.end, ['benchmarks'], {
      benchmarks: '["sp500"]',
    });
    const sp500 = namedSeriesOf(body, 'benchmarks').sp500 ?? [];
    expect(sp500).toHaveLength(dayDiff(scenario.end, scenario.start) + 1);
    expect(sp500[0]).toBeCloseTo(1, 9);
  });

  test('the benchmark follows the index: close(day) / close(start) in the portfolio currency', async ({
    api,
  }) => {
    const { scenario, stored } = await benchmarkScenario(api, 'PLN');
    const body = await fetchVectors(api, scenario, scenario.start, scenario.end, ['benchmarks'], {
      benchmarks: '["sp500"]',
    });
    const sp500 = namedSeriesOf(body, 'benchmarks').sp500 ?? [];
    const model = buildModel([], 'PLN', scenario.start, scenario.end);
    expectSeries(
      sp500,
      expectedBenchmark(stored, scenario.start, scenario.end),
      model.dates,
      'S&P 500 rebased'
    );
  });

  test('the shape of the benchmark is the index shape (only a constant factor may differ)', async ({
    api,
  }) => {
    const { scenario, stored } = await benchmarkScenario(api, 'PLN');
    const body = await fetchVectors(api, scenario, scenario.start, scenario.end, ['benchmarks'], {
      benchmarks: '["sp500"]',
    });
    const sp500 = namedSeriesOf(body, 'benchmarks').sp500 ?? [];
    const expected = expectedBenchmark(stored, scenario.start, scenario.end);
    const first = sp500[0] ?? NaN;
    expectSeries(
      sp500.map((value) => (value ?? NaN) / first),
      expected,
      datesOf(body),
      'S&P 500 shape'
    );
  });

  test('a benchmark in a EUR portfolio is also rebased to 1.0', async ({ api }) => {
    const { scenario } = await benchmarkScenario(api, 'EUR');
    const body = await fetchVectors(api, scenario, scenario.start, scenario.end, ['benchmarks'], {
      benchmarks: '["sp500"]',
    });
    expect((namedSeriesOf(body, 'benchmarks').sp500 ?? [])[0]).toBeCloseTo(1, 9);
  });

  test('every known benchmark is drawn, an unknown key is skipped, never an error', async ({
    api,
  }) => {
    const { scenario } = await benchmarkScenario(api, 'PLN');
    const body = await fetchVectors(api, scenario, scenario.start, scenario.end, ['benchmarks'], {
      benchmarks: '["nasdaq","wig20","dax"]',
    });
    // The index history is backfilled from the provider on the first request.
    const drawn = namedSeriesOf(body, 'benchmarks');
    expect(Object.keys(drawn).sort()).toEqual(['nasdaq', 'wig20']);
    expect(drawn.nasdaq?.[0]).toBeCloseTo(1, 9);
    expect(drawn.wig20?.[0]).toBeCloseTo(1, 9);
  });

  test('benchmarks are returned only when asked for', async ({ api }) => {
    const { scenario } = await benchmarkScenario(api, 'PLN');
    const without = await fetchVectors(
      api,
      scenario,
      scenario.start,
      scenario.end,
      ['profit_vector'],
      {
        benchmarks: '["sp500"]',
      }
    );
    expect(without.benchmarks).toBeUndefined();
    const all = await fetchVectors(api, scenario, scenario.start, scenario.end, undefined, {
      benchmarks: '["sp500"]',
    });
    expect(Object.keys(namedSeriesOf(all, 'benchmarks'))).toEqual(['sp500']);
    const none = await fetchVectors(api, scenario, scenario.start, scenario.end, ['benchmarks']);
    expect(namedSeriesOf(none, 'benchmarks')).toEqual({});
  });
});

// ---------------------------------------------------------------------------------------------
// UI tests
// ---------------------------------------------------------------------------------------------

const VECTORS_URL = '/portfolios/portfolio-vectors';
const warsawToday = (): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());
const plNumber = new Intl.NumberFormat('pl-PL', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const normalizeSpaces = (text: string): string => text.replace(/[\u00a0\u202f]/g, ' ');
const pl = (value: number): string => normalizeSpaces(plNumber.format(value));

const chartsPath = (name: string): string => `/pockets/${encodeURIComponent(name)}/charts`;

const isVectorsResponse = (response: Response): boolean =>
  response.url().includes(VECTORS_URL) && response.request().method() === 'GET';

/** Opens the charts page and waits for the first vectors response. */
async function openCharts(page: Page, name: string): Promise<Response> {
  const [response] = await Promise.all([
    page.waitForResponse(isVectorsResponse),
    page.goto(chartsPath(name)),
  ]);
  return response;
}

const queryOf = (response: Response): URLSearchParams => new URL(response.url()).searchParams;

const card = (page: Page, title: string): Locator =>
  page
    .locator('.MuiCard-root')
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) });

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

test.describe('PocketChartsPage', () => {
  test('requests the whole history up to today and draws every chart', async ({ api, appPage }) => {
    const scenario = await createScenario(api, mainLegs());
    const response = await openCharts(appPage, scenario.name);

    const query = queryOf(response);
    expect(query.get('portfolioName')).toBe(scenario.name);
    expect(query.get('startDate')).toBe(scenario.start);
    expect(query.get('endDate')).toBe(warsawToday());
    expect(query.get('interval')).toBe('1d');
    expect(response.status()).toBe(200);

    await expect(
      appPage.getByRole('heading', { name: `Wykresy — ${scenario.name}` })
    ).toBeVisible();
    for (const title of [
      'Wartość portfela',
      'Zysk / Strata',
      'Wpłaty netto',
      'Saldo kosztów transakcji',
      'Wolna gotówka',
      'Dywidendy skumulowane',
      'Zwrot (%)',
      'Drawdown (%)',
      'Wartość portfela vs Wpłaty netto',
    ]) {
      const path = card(appPage, title).locator('path.recharts-line-curve').first();
      await expect(path, title).toBeVisible();
      const d = (await path.getAttribute('d')) ?? '';
      expect(d.length, `${title}: the line has a path`).toBeGreaterThan(20);
      expect(d, `${title}: no NaN in the path`).not.toContain('NaN');
    }
    for (const title of ['Aktywa — stos', 'Klasy aktywów — stos']) {
      await expect(
        card(appPage, title).locator('path.recharts-area-area').first(),
        title
      ).toBeVisible();
    }
    for (const title of ['Alokacja aktywów', 'Podział na waluty']) {
      await expect(
        card(appPage, title).locator('path.recharts-sector').first(),
        title
      ).toBeVisible();
    }
  });

  test('loading the page asks for the vectors once, again only when fresh prices land', async ({
    api,
    appPage,
  }) => {
    const scenario = await createScenario(api, mainLegs());
    const requests: string[] = [];
    appPage.on('request', (request) => {
      if (request.url().includes(VECTORS_URL)) requests.push(request.url());
    });
    await openCharts(appPage, scenario.name);
    await expect(
      card(appPage, 'Wartość portfela').locator('path.recharts-line-curve')
    ).toBeVisible();
    // usePositions invalidates the vectors when a price refresh lands (a second, identical
    // request); the page never asks for different data or more than that.
    expect(requests.length).toBeGreaterThanOrEqual(1);
    expect(requests.length).toBeLessThanOrEqual(2);
    expect(new Set(requests).size).toBe(1);
  });

  test('the tooltip shows the exact value and date, Polish formatted', async ({ api, appPage }) => {
    const scenario = await createScenario(api, mainLegs());
    const body = await fetchVectors(api, scenario, scenario.start, todayUtc());
    await openCharts(appPage, scenario.name);
    const chart = card(appPage, 'Wartość portfela');
    const value = seriesOf(body, 'pocket_value_vector');
    const dates = datesOf(body);
    const buyDay = dayDiff(dayAgo(weekdayAgo(35)), scenario.start);

    for (const index of [0, buyDay, value.length - 1]) {
      const text = await hoverPoint(appPage, chart, index, value.length);
      const day = dates[index] ?? '';
      const [year, month, date] = day.split('-');
      expect(text, `day ${day}`).toContain(`${date}.${month}.${year}`);
      expect(text, `day ${day}`).toContain(`Wartość portfela : ${pl(value[index] ?? NaN)} PLN`);
    }
    // the first point is the 20 000 deposit
    expect(await hoverPoint(appPage, chart, 0, value.length)).toContain('20 000,00 PLN');
    // never an English decimal point
    expect(await hoverPoint(appPage, chart, value.length - 1, value.length)).toMatch(
      /\d,\d{2} PLN/
    );
  });

  test('the comparison chart legend names both series and the tooltip carries both values', async ({
    api,
    appPage,
  }) => {
    const scenario = await createScenario(api, mainLegs());
    const body = await fetchVectors(api, scenario, scenario.start, todayUtc());
    await openCharts(appPage, scenario.name);
    const chart = card(appPage, 'Wartość portfela vs Wpłaty netto');
    await expect(chart.locator('.recharts-legend-wrapper')).toContainText('Wartość portfela');
    await expect(chart.locator('.recharts-legend-wrapper')).toContainText('Wpłaty netto');

    const value = seriesOf(body, 'pocket_value_vector');
    const deposits = seriesOf(body, 'net_deposits_vector');
    const last = value.length - 1;
    const text = await hoverPoint(appPage, chart, last, value.length);
    expect(text).toContain(`Wartość portfela : ${pl(value[last] ?? NaN)} PLN`);
    expect(text).toContain(`Wpłaty netto : ${pl(deposits[last] ?? NaN)} PLN`);
    expect(text).toContain('23 000,00 PLN');
  });

  test('percent charts print percent in the tooltip', async ({ api, appPage }) => {
    const scenario = await createScenario(api, mainLegs());
    const body = await fetchVectors(api, scenario, scenario.start, todayUtc());
    await openCharts(appPage, scenario.name);
    const drawdown = seriesOf(body, 'drawdown_vector');
    const text = await hoverPoint(
      appPage,
      card(appPage, 'Drawdown (%)'),
      drawdown.length - 1,
      drawdown.length
    );
    expect(text).toMatch(/Drawdown : -?\d+,\d{2}\s?%/);
  });

  test('"Zwrot (%)" is the time-weighted return of ADR-0004, not profit over net deposits', async ({
    api,
    appPage,
  }) => {
    test.fail(
      true,
      'Open (B): the Zwrot (%) chart plots profit over net deposits, not the TWR of ADR-0004 (the subtitle says so).'
    );
    const scenario = await createScenario(api, mainLegs());
    const body = await fetchVectors(api, scenario, scenario.start, todayUtc());
    await openCharts(appPage, scenario.name);
    const twr = seriesOf(body, 'twr_index_vector');
    const last = twr.length - 1;
    const text = await hoverPoint(appPage, card(appPage, 'Zwrot (%)'), last, twr.length);
    const expected = ((twr[last] ?? NaN) - 1) * 100;
    expect(text).toContain(`Zwrot : ${pl(expected)}`);
  });

  test('stack chart subtitles describe the currency of the plotted values', async ({
    api,
    appPage,
  }) => {
    const scenario = await createScenario(api, mainLegs());
    const body = await fetchVectors(api, scenario, scenario.start, todayUtc(), ['assets']);
    const aapl = namedSeriesOf(body, 'assets').AAPL ?? [];
    // the API converts every asset to the portfolio currency (PLN): 5 x close x 4
    expect(aapl.at(-1)).toBeCloseTo(5 * close('AAPL', todayUtc()) * 4, 6);
    await openCharts(appPage, scenario.name);
    await expect(card(appPage, 'Aktywa — stos')).toBeVisible();
    await expect(card(appPage, 'Aktywa — stos')).not.toContainText('walutach natywnych');
    await expect(card(appPage, 'Klasy aktywów — stos')).not.toContainText('walutach natywnych');
  });

  test('allocation and currency pies show the holdings and the cash', async ({ api, appPage }) => {
    const scenario = await createScenario(api, mainLegs());
    await openCharts(appPage, scenario.name);
    const allocation = card(appPage, 'Alokacja aktywów');
    for (const label of ['AAPL', 'CDR.WA', 'Gotówka']) {
      await expect(allocation.locator('.recharts-legend-wrapper')).toContainText(label);
    }
    const currencies = card(appPage, 'Podział na waluty');
    await expect(currencies.locator('.recharts-legend-wrapper')).toContainText('PLN');
    await expect(currencies.locator('.recharts-legend-wrapper')).toContainText('USD');
    await expect(currencies).toContainText('w PLN');
  });

  test('a date preset changes the request and the plotted range', async ({ api, appPage }) => {
    const scenario = await createScenario(api, mainLegs());
    await openCharts(appPage, scenario.name);
    const chart = card(appPage, 'Wartość portfela');
    await expect(chart.locator('path.recharts-line-curve')).toBeVisible();
    const before = await chart.locator('path.recharts-line-curve').getAttribute('d');

    const today = warsawToday();
    const expectedStart = oneMonthBefore(today);
    const [response] = await Promise.all([
      appPage.waitForResponse(
        (candidate) =>
          isVectorsResponse(candidate) && queryOf(candidate).get('startDate') === expectedStart
      ),
      appPage.getByRole('button', { name: '1M', exact: true }).click(),
    ]);
    const query = queryOf(response);
    expect(query.get('startDate')).toBe(expectedStart);
    expect(query.get('endDate')).toBe(today);
    expect(query.get('portfolioName')).toBe(scenario.name);
    expect(query.get('interval')).toBe('1d');

    const body = await fetchVectors(api, scenario, expectedStart, today);
    const value = seriesOf(body, 'pocket_value_vector');
    const text = await hoverPoint(appPage, chart, 0, value.length);
    const [year, month, date] = expectedStart.split('-');
    expect(text).toContain(`${date}.${month}.${year}`);
    expect(text).toContain(pl(value[0] ?? NaN));
    expect(await chart.locator('path.recharts-line-curve').getAttribute('d')).not.toBe(before);
    await expect(appPage.getByRole('button', { name: '1M', exact: true })).toHaveClass(
      /MuiButton-contained/
    );
  });

  test('the date fields change the request and the plotted range', async ({ api, appPage }) => {
    const scenario = await createScenario(api, mainLegs());
    await openCharts(appPage, scenario.name);
    const from = shiftDay(scenario.start, 20);
    const to = shiftDay(todayUtc(), -3);

    // A price refresh landing meanwhile re-asks with the old parameters: wait for the new ones.
    const [fromResponse] = await Promise.all([
      appPage.waitForResponse(
        (response) => isVectorsResponse(response) && queryOf(response).get('startDate') === from
      ),
      appPage.getByLabel('Od').fill(from),
    ]);
    expect(queryOf(fromResponse).get('startDate')).toBe(from);
    expect(queryOf(fromResponse).get('endDate')).toBe(warsawToday());

    const [toResponse] = await Promise.all([
      appPage.waitForResponse(
        (response) => isVectorsResponse(response) && queryOf(response).get('endDate') === to
      ),
      appPage.getByLabel('Do').fill(to),
    ]);
    expect(queryOf(toResponse).get('startDate')).toBe(from);
    expect(queryOf(toResponse).get('endDate')).toBe(to);

    const body = await fetchVectors(api, scenario, from, to);
    const value = seriesOf(body, 'pocket_value_vector');
    expect(value).toHaveLength(dayDiff(to, from) + 1);
    const chart = card(appPage, 'Wartość portfela');
    const last = await hoverPoint(appPage, chart, value.length - 1, value.length);
    const [year, month, date] = to.split('-');
    expect(last).toContain(`${date}.${month}.${year}`);
    expect(last).toContain(pl(value.at(-1) ?? NaN));
    const first = await hoverPoint(appPage, chart, 0, value.length);
    expect(first).toContain(pl(value[0] ?? NaN));
  });

  test('an impossible range shows the API error and no crash', async ({
    api,
    appPage,
    consoleErrors,
  }) => {
    const scenario = await createScenario(api, mainLegs());
    await openCharts(appPage, scenario.name);
    const badStart = shiftDay(todayUtc(), 1);
    const [response] = await Promise.all([
      appPage.waitForResponse(
        (candidate) =>
          isVectorsResponse(candidate) && queryOf(candidate).get('startDate') === badStart
      ),
      appPage.getByLabel('Od').fill(badStart),
    ]);
    expect(response.status()).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'INVALID_DATE_RANGE' });
    await expect(appPage.getByRole('alert')).toContainText(
      'Błąd podczas ładowania danych analitycznych'
    );
    await expect(
      appPage.getByRole('heading', { name: `Wykresy — ${scenario.name}` })
    ).toBeVisible();
    // the browser logs the failed request itself; nothing else may be reported
    expect(consoleErrors.every((message) => message.includes('400'))).toBe(true);
    consoleErrors.length = 0;
  });

  test('an empty portfolio shows an empty state in every chart instead of blank axes', async ({
    api,
    appPage,
  }) => {
    const name = uniqueName('Pusty');
    await api.createPortfolio(name);
    const response = await openCharts(appPage, name);
    expect(await response.json()).toEqual({});
    await expect(appPage.getByRole('heading', { name: `Wykresy — ${name}` })).toBeVisible();

    await expect(card(appPage, 'Alokacja aktywów')).toContainText('Brak danych');
    await expect(card(appPage, 'Aktywa — stos')).toContainText('Brak danych o aktywach');
    await expect(card(appPage, 'Klasy aktywów — stos')).toContainText(
      'Brak danych o klasach aktywów'
    );
    await expect(card(appPage, 'Podział na waluty')).toContainText('Brak danych');
    for (const title of [
      'Wartość portfela',
      'Zysk / Strata',
      'Wpłaty netto',
      'Zwrot (%)',
      'XIRR (%)',
    ]) {
      await expect(card(appPage, title), title).toContainText('Brak danych');
    }
  });

  test('a portfolio in EUR is titled and labelled in EUR', async ({ api, appPage }) => {
    const legs: Leg[] = [
      { type: 'deposit', ago: 40, amount: 5_000 },
      { type: 'buy', ago: weekdayAgo(30), ticker: 'CDR.WA', quantity: 10 },
    ];
    const scenario = await createScenario(api, legs, { currency: 'EUR' });
    const body = await fetchVectors(api, scenario, scenario.start, todayUtc());
    await openCharts(appPage, scenario.name);
    const chart = card(appPage, 'Wartość portfela');
    await expect(chart).toContainText('Wartość (EUR)');
    const value = seriesOf(body, 'pocket_value_vector');
    const text = await hoverPoint(appPage, chart, value.length - 1, value.length);
    expect(text).toContain(`Wartość portfela : ${pl(value.at(-1) ?? NaN)} EUR`);
  });

  test('an unknown portfolio shows the not-found page', async ({ appPage, consoleErrors }) => {
    await appPage.goto(chartsPath(uniqueName('Missing')));
    await expect(appPage.getByRole('heading', { name: /Nie znaleziono portfela/ })).toBeVisible();
    // the browser logs the failed lookups (404) itself; nothing else may be reported
    expect(consoleErrors.every((message) => message.includes('404'))).toBe(true);
    consoleErrors.length = 0;
  });
});

/** The calendar day one month before `day`, clamped to the month length like dayjs does. */
function oneMonthBefore(day: string): string {
  const [yearText, monthText, dayText] = day.split('-');
  const year = Number(yearText);
  const month = Number(monthText) - 1;
  const target = new Date(Date.UTC(year, month - 1, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
  ).getUTCDate();
  target.setUTCDate(Math.min(Number(dayText), lastDay));
  return isoDay(target);
}

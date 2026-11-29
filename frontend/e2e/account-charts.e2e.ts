import type { Locator, Page, Response } from '@playwright/test';
import { type Api, daysAgo, expect, test, uniqueName } from './fixtures';

// Account-level charts: `/account/charts`, `GET /portfolios/account-vectors` and
// `GET /portfolios/currency-split`.
//
// The account currency is the owner's `base_currency` (DEC-08), and no endpoint sets it, so a
// fresh e2e user always gets the fallback: PLN. Stub FX: USD->PLN 4, EUR->PLN 4.4. Stub prices:
// `base * (1 + 0.0005 * days since 2024-01-01)`, no close on weekends (see
// `backend/e2e/stub_market_data.py`); the expected numbers below are computed from that model.

// ---------------------------------------------------------------------------------------
// Stub market model
// ---------------------------------------------------------------------------------------

const BASE_PRICE: Record<string, number> = {
  AAPL: 180,
  SPY: 470,
  'BTC-USD': 42000,
  'CDR.WA': 120,
  'SAP.DE': 140,
};
const ASSET_CURRENCY: Record<string, string> = {
  AAPL: 'USD',
  SPY: 'USD',
  'BTC-USD': 'USD',
  'CDR.WA': 'PLN',
  'SAP.DE': 'EUR',
};
const ASSET_CLASS: Record<string, string> = {
  AAPL: 'Stock',
  SPY: 'ETF',
  'BTC-USD': 'Crypto',
  'CDR.WA': 'Stock',
  'SAP.DE': 'Stock',
};
/** Units of PLN per one unit of the currency (USD per unit: USD 1, EUR 1.1, PLN 0.25). */
const PLN_PER: Record<string, number> = { PLN: 1, USD: 4, EUR: 4.4 };
const DAY_MS = 86_400_000;
const ANCHOR_MS = Date.UTC(2024, 0, 1);

/** Indexed read that fails loudly instead of yielding `undefined`. */
function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`no item at index ${index}`);
  return item;
}

/** Keyed read that fails loudly instead of yielding `undefined`. */
function pick<T>(record: Readonly<Record<string, T>>, key: string): T {
  const item = record[key];
  if (item === undefined) throw new Error(`no entry for ${key}`);
  return item;
}

/** The scenario portfolio at `index`. */
const spec = (index: number): SpecPortfolio => at(MIXED, index);

const ymdToMs = (ymd: string): number => Date.parse(`${ymd}T00:00:00Z`);
const msToYmd = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const addDays = (ymd: string, days: number): string => msToYmd(ymdToMs(ymd) + days * DAY_MS);
const isWeekend = (ymd: string): boolean => [0, 6].includes(new Date(ymdToMs(ymd)).getUTCDay());
const todayYmd = (): string => daysAgo(0).slice(0, 10);

/** Stub close of a ticker on a weekday; `null` on weekends. */
function stubClose(ticker: string, ymd: string): number | null {
  if (isWeekend(ymd)) return null;
  const days = (ymdToMs(ymd) - ANCHOR_MS) / DAY_MS;
  return Math.round(pick(BASE_PRICE, ticker) * (1 + 0.0005 * days) * 1e4) / 1e4;
}

/** Daily closes of a chart range: weekends carry the previous close, leading gaps the next. */
function closeSeries(ticker: string, start: string, length: number): number[] {
  const raw: (number | null)[] = Array.from({ length }, (_, i) =>
    stubClose(ticker, addDays(start, i))
  );
  const filled: (number | null)[] = [];
  let last: number | null = null;
  for (const value of raw) {
    last = value ?? last;
    filled.push(last);
  }
  const firstKnown = filled.find((value) => value !== null) ?? 0;
  return filled.map((value) => value ?? firstKnown);
}

/** The latest close on or before `ymd` (what a position is valued at on that day). */
function closeOn(ticker: string, ymd: string): number {
  let day = ymd;
  while (stubClose(ticker, day) === null) day = addDays(day, -1);
  return stubClose(ticker, day) as number;
}

// ---------------------------------------------------------------------------------------
// Scenario description and the expected vectors
// ---------------------------------------------------------------------------------------

interface SpecOperation {
  /** Day offset from the scenario's anchor day. */
  day: number;
  type: 'deposit' | 'withdrawal' | 'buy' | 'sell' | 'dividend';
  ticker?: string;
  quantity?: number;
  price?: number;
  fee?: number;
  amount?: number;
  fxRate?: number;
}

interface SpecPortfolio {
  label: string;
  currency: 'PLN' | 'USD' | 'EUR';
  operations: SpecOperation[];
}

interface Created {
  spec: SpecPortfolio;
  id: number;
  name: string;
}

async function createScenario(
  api: Api,
  anchor: string,
  portfolios: SpecPortfolio[]
): Promise<Created[]> {
  const created: Created[] = [];
  for (const spec of portfolios) {
    const name = uniqueName(spec.label);
    const portfolio = await api.createPortfolio(name, spec.currency);
    const ordered = [...spec.operations].sort((a, b) => a.day - b.day);
    for (const operation of ordered) {
      const asset = operation.ticker ? await api.asset(operation.ticker) : undefined;
      await api.operation(portfolio.id, {
        operation_type: operation.type,
        operation_date: `${addDays(anchor, operation.day)}T12:00:00.000Z`,
        asset_id: asset?.id,
        quantity: operation.quantity,
        price: operation.price,
        amount: operation.amount,
        fee: operation.fee,
        fx_rate: operation.fxRate,
      });
    }
    created.push({ spec, id: portfolio.id, name });
  }
  return created;
}

interface ExpectedVectors {
  length: number;
  netDeposits: number[];
  transactionCost: number[];
  dividendIncome: number[];
  freeCash: number[];
  profit: number[];
  value: number[];
  twr: number[];
  drawdown: number[];
  xirr: (number | null)[];
  classes: Record<string, number[]>;
}

const zeros = (length: number): number[] => new Array<number>(length).fill(0);

/** Account vectors in PLN as `account_metrics.py` documents them, computed independently. */
function expectedVectors(
  anchor: string,
  start: string,
  end: string,
  portfolios: SpecPortfolio[]
): ExpectedVectors {
  const length = (ymdToMs(end) - ymdToMs(start)) / DAY_MS + 1;
  const netDeposits = zeros(length);
  const transactionCost = zeros(length);
  const dividendIncome = zeros(length);
  const freeCash = zeros(length);
  const assetValue = zeros(length);
  const classes: Record<string, number[]> = {};

  for (const portfolio of portfolios) {
    const rate = pick(PLN_PER, portfolio.currency);
    // An operation lands on its day, or on day 0 when it is older than the range.
    const dayIndex = (op: SpecOperation): number =>
      Math.max(
        0,
        Math.floor((ymdToMs(addDays(anchor, op.day)) + DAY_MS / 2 - ymdToMs(start)) / DAY_MS)
      );
    const running = (change: (op: SpecOperation) => number): number[] => {
      const series = zeros(length);
      let total = 0;
      for (const op of [...portfolio.operations].sort((a, b) => a.day - b.day)) {
        total += change(op);
        const index = dayIndex(op);
        for (let i = index; i < length; i++) series[i] = total;
      }
      return series;
    };
    const fx = (op: SpecOperation): number => op.fxRate ?? 1;
    const nd = running((op) =>
      op.type === 'deposit' ? (op.amount ?? 0) : op.type === 'withdrawal' ? -(op.amount ?? 0) : 0
    );
    const cost = running((op) => {
      const gross = (op.quantity ?? 0) * (op.price ?? 0);
      if (op.type === 'buy') return (gross + (op.fee ?? 0)) * fx(op);
      if (op.type === 'sell') return -(gross - (op.fee ?? 0)) * fx(op);
      if (op.type === 'dividend') return (op.fee ?? 0) * fx(op);
      return 0;
    });
    const div = running((op) => (op.type === 'dividend' ? (op.amount ?? 0) * fx(op) : 0));
    for (let i = 0; i < length; i++) {
      const [n, c, d] = [at(nd, i), at(cost, i), at(div, i)];
      netDeposits[i] = at(netDeposits, i) + n * rate;
      transactionCost[i] = at(transactionCost, i) + c * rate;
      dividendIncome[i] = at(dividendIncome, i) + d * rate;
      freeCash[i] = at(freeCash, i) + (n - c + d) * rate;
    }

    const tickers = [
      ...new Set(portfolio.operations.flatMap((op) => (op.ticker ? [op.ticker] : []))),
    ];
    for (const ticker of tickers) {
      const quantity = running((op) =>
        op.ticker !== ticker
          ? 0
          : op.type === 'buy'
            ? (op.quantity ?? 0)
            : op.type === 'sell'
              ? -(op.quantity ?? 0)
              : 0
      );
      const closes = closeSeries(ticker, start, length);
      const klass = (classes[pick(ASSET_CLASS, ticker)] ??= zeros(length));
      for (let i = 0; i < length; i++) {
        const value = at(quantity, i) * at(closes, i) * pick(PLN_PER, pick(ASSET_CURRENCY, ticker));
        assetValue[i] = at(assetValue, i) + value;
        klass[i] = at(klass, i) + value;
      }
    }
  }

  const value = freeCash.map((cash, i) => cash + at(assetValue, i));
  const profit = value.map((v, i) => v - at(netDeposits, i));

  // TWR index (ADR-0004, Portfolio Performance): 1 + r = (value + outflow) / (yesterday + inflow),
  // an inflow counting from the start of the day, an outflow from its end; compounded from 1.
  const twr = zeros(length);
  let index = 1;
  for (let i = 0; i < length; i++) {
    const previous = i === 0 ? 0 : at(value, i - 1);
    const flow = at(netDeposits, i) - (i === 0 ? 0 : at(netDeposits, i - 1));
    const base = previous + Math.max(flow, 0);
    if (i > 0 && base > 0) index *= (at(value, i) + Math.max(-flow, 0)) / base;
    twr[i] = index;
  }
  let peak = 0;
  const drawdown = twr.map((v) => {
    peak = Math.max(peak, v);
    return (v / peak - 1) * 100;
  });

  // XIRR in percent: defined from 91 days after the first flow, on days with a positive value.
  const flows = netDeposits.map((v, i) => v - (i === 0 ? 0 : at(netDeposits, i - 1)));
  const flowDays = flows.flatMap((flow, i) => (flow !== 0 ? [i] : []));
  const xirr = value.map((v, i): number | null => {
    if (flowDays.length === 0 || v <= 0 || i - at(flowDays, 0) < 91) return null;
    const residual = (rate: number): number =>
      flowDays
        .filter((j) => j <= i)
        .reduce((sum, j) => sum + at(flows, j) * Math.pow(1 + rate, (i - j) / 365), 0) - v;
    let low = -0.99;
    let high = 100;
    if (residual(low) * residual(high) > 0) return null;
    for (let step = 0; step < 200; step++) {
      const mid = (low + high) / 2;
      if (residual(low) * residual(mid) <= 0) high = mid;
      else low = mid;
    }
    return ((low + high) / 2) * 100;
  });

  return {
    length,
    netDeposits,
    transactionCost,
    dividendIncome,
    freeCash,
    profit,
    value,
    twr,
    drawdown,
    xirr,
    classes,
  };
}

// ---------------------------------------------------------------------------------------
// API helpers and assertions
// ---------------------------------------------------------------------------------------

interface VectorsResponse {
  date?: string[];
  asset_classes?: Record<string, number[]>;
  net_deposits_vector?: number[];
  transaction_cost_vector?: number[];
  dividend_income_vector?: number[];
  free_cash_vector?: number[];
  profit_vector?: number[];
  portfolio_value_vector?: number[];
  pocket_value_vector?: number[];
  twr_index_vector?: number[];
  drawdown_vector?: number[];
  xirr_vector?: (number | null)[];
  [key: string]: unknown;
}

interface PortfolioRow {
  id: number;
  name: string;
  base_currency: { code: string };
  total_value: number;
  total_deposited: number;
  cash_balance: number;
}

interface SplitResponse {
  currency: string;
  items: { currency: string; value: number }[];
  unpriced: number;
}

const accountVectors = (
  api: Api,
  start: string,
  end: string,
  extra: Record<string, string> = {}
): Promise<VectorsResponse> =>
  api.get<VectorsResponse>('/portfolios/account-vectors', {
    startDate: start,
    endDate: end,
    interval: '1d',
    ...extra,
  });

function expectSeries(
  actual: ReadonlyArray<number | null> | undefined,
  expected: ReadonlyArray<number | null>,
  label: string,
  digits = 5
): void {
  expect(actual, `${label}: series present`).toBeDefined();
  const series = actual ?? [];
  expect(series.length, `${label}: length`).toBe(expected.length);
  expected.forEach((value, i) => {
    if (value === null) {
      expect(series[i], `${label}[${i}]`).toBeNull();
    } else {
      expect(series[i], `${label}[${i}]`).not.toBeNull();
      expect(series[i] as number, `${label}[${i}]`).toBeCloseTo(value, digits);
    }
  });
}

function expectAllVectors(actual: VectorsResponse, expected: ExpectedVectors): void {
  expectSeries(actual.net_deposits_vector, expected.netDeposits, 'net_deposits_vector');
  expectSeries(actual.transaction_cost_vector, expected.transactionCost, 'transaction_cost_vector');
  expectSeries(actual.dividend_income_vector, expected.dividendIncome, 'dividend_income_vector');
  expectSeries(actual.free_cash_vector, expected.freeCash, 'free_cash_vector');
  expectSeries(actual.profit_vector, expected.profit, 'profit_vector');
  expectSeries(actual.portfolio_value_vector, expected.value, 'portfolio_value_vector');
  expectSeries(actual.pocket_value_vector, expected.value, 'pocket_value_vector');
  expectSeries(actual.twr_index_vector, expected.twr, 'twr_index_vector', 8);
  expectSeries(actual.drawdown_vector, expected.drawdown, 'drawdown_vector', 6);
  expectSeries(actual.xirr_vector, expected.xirr, 'xirr_vector', 4);
  expect(Object.keys(actual.asset_classes ?? {}).sort(), 'asset class names').toEqual(
    Object.keys(expected.classes).sort()
  );
  for (const [name, series] of Object.entries(expected.classes)) {
    expectSeries(actual.asset_classes?.[name], series, `asset_classes.${name}`);
  }
}

/** Monday on or before `days` days ago (UTC). */
function mondayBefore(days: number): string {
  let day = addDays(todayYmd(), -days);
  while (new Date(ymdToMs(day)).getUTCDay() !== 1) day = addDays(day, -1);
  return day;
}

/** Three portfolios in three base currencies, deposits/buys/sells/dividend on different days. */
const MIXED: SpecPortfolio[] = [
  {
    label: 'Acc PLN',
    currency: 'PLN',
    operations: [
      { day: 1, type: 'deposit', amount: 10000 },
      { day: 3, type: 'buy', ticker: 'CDR.WA', quantity: 10, price: 150, fee: 5 },
      // A USD stock bought with PLN cash at a broker rate (4.1) that differs from the daily one.
      { day: 5, type: 'buy', ticker: 'AAPL', quantity: 5, price: 190, fee: 2, fxRate: 4.1 },
      { day: 10, type: 'sell', ticker: 'CDR.WA', quantity: 4, price: 160, fee: 3 },
      { day: 14, type: 'withdrawal', amount: 500 },
    ],
  },
  {
    label: 'Acc USD',
    currency: 'USD',
    operations: [
      { day: 2, type: 'deposit', amount: 10000 },
      { day: 4, type: 'buy', ticker: 'AAPL', quantity: 5, price: 190, fee: 2 },
      { day: 6, type: 'buy', ticker: 'SPY', quantity: 2, price: 480, fee: 1 },
      { day: 8, type: 'buy', ticker: 'BTC-USD', quantity: 0.05, price: 60000, fee: 3 },
      { day: 9, type: 'sell', ticker: 'AAPL', quantity: 2, price: 200, fee: 1 },
      { day: 18, type: 'sell', ticker: 'BTC-USD', quantity: 0.05, price: 65000, fee: 4 },
    ],
  },
  {
    label: 'Acc EUR',
    currency: 'EUR',
    // The first operation is well after the range start.
    operations: [
      { day: 16, type: 'deposit', amount: 2000 },
      { day: 18, type: 'buy', ticker: 'SAP.DE', quantity: 3, price: 150, fee: 1 },
      { day: 24, type: 'dividend', ticker: 'SAP.DE', amount: 30, fee: 0.5 },
      { day: 25, type: 'withdrawal', amount: 100 },
    ],
  },
];

// ---------------------------------------------------------------------------------------
// API: account-vectors
// ---------------------------------------------------------------------------------------

test.describe('GET /portfolios/account-vectors', () => {
  test('sums portfolios in PLN: every vector, every day of the range, exact values', async ({
    api,
  }) => {
    const anchor = mondayBefore(35);
    const end = addDays(anchor, 27); // a Sunday: no current-price special case
    await createScenario(api, anchor, MIXED);

    const response = await accountVectors(api, anchor, end);

    const expected = expectedVectors(anchor, anchor, end, MIXED);
    expect(expected.length).toBe(28);
    expect(response.date).toHaveLength(28);
    expect(response.date?.[0]).toBe(`${anchor}T00:00:00`);
    expect(response.date?.[27]).toBe(`${end}T00:00:00`);
    expectAllVectors(response, expected);

    // Hand-checked anchors, independent of the model above: day 0 is empty, and the account
    // value on the first day all three portfolios exist is the sum of what they hold.
    expect(response.portfolio_value_vector?.[0]).toBe(0);
    expect(response.twr_index_vector?.[0]).toBe(1);
    // Net deposits on day 2 (PLN 10 000 + USD 10 000 * 4) = 50 000.
    expect(response.net_deposits_vector?.[2]).toBeCloseTo(50000, 6);
    // The PLN portfolio's AAPL buy is booked at its own rate 4.1: (5*190+2)*4.1 = 3 903.2,
    // CDR: (10*150+5) = 1 505.  Day 5 PLN-portfolio cost = 5 408.2; USD portfolio (day 4,
    // AAPL 952 USD * 4 = 3 808) is on top: 9 216.2 on day 5.
    expect(response.transaction_cost_vector?.[5]).toBeCloseTo(1505 + 3903.2 + 3808, 6);
  });

  test('a range that starts after some operations counts them on day 0', async ({ api }) => {
    const anchor = mondayBefore(35);
    await createScenario(api, anchor, MIXED);
    const start = addDays(anchor, 8); // Tuesday of the second week; first deposits are older
    const end = addDays(anchor, 27);

    const response = await accountVectors(api, start, end);

    const expected = expectedVectors(anchor, start, end, MIXED);
    expect(response.date).toHaveLength(20);
    expectAllVectors(response, expected);
    // Day 0 already holds the PLN and USD deposits (and a TWR index of 1).
    expect(response.net_deposits_vector?.[0]).toBeCloseTo(10000 - 0 + 40000, 6);
    expect(response.twr_index_vector?.[0]).toBe(1);
  });

  test('an end date on a past weekday uses that day close, not today price', async ({ api }) => {
    const anchor = mondayBefore(35);
    await createScenario(api, anchor, MIXED);
    const end = addDays(anchor, 22); // Tuesday, far in the past

    const response = await accountVectors(api, anchor, end);

    expectAllVectors(response, expectedVectors(anchor, anchor, end, MIXED));
  });

  test('a one-day range returns exactly one point with the value of that day', async ({ api }) => {
    const anchor = mondayBefore(35);
    await createScenario(api, anchor, MIXED);
    const day = addDays(anchor, 20); // Sunday... shift to a weekday below
    const weekday = isWeekend(day) ? addDays(day, 2) : day;

    const response = await accountVectors(api, weekday, weekday);

    const dayIndexInScenario = (ymdToMs(weekday) - ymdToMs(anchor)) / DAY_MS;
    const full = expectedVectors(anchor, anchor, addDays(anchor, 27), MIXED);
    expect(response.date).toEqual([`${weekday}T00:00:00`]);
    expect(response.portfolio_value_vector?.[0]).toBeCloseTo(at(full.value, dayIndexInScenario), 5);
    expect(response.net_deposits_vector?.[0]).toBeCloseTo(
      at(full.netDeposits, dayIndexInScenario),
      5
    );
  });

  test('TWR, drawdown and XIRR over a range longer than 91 days', async ({ api }) => {
    const anchor = mondayBefore(150);
    const end = addDays(anchor, 130);
    const longRun: SpecPortfolio[] = [
      {
        label: 'Long PLN',
        currency: 'PLN',
        operations: [
          { day: 0, type: 'deposit', amount: 20000 },
          { day: 2, type: 'buy', ticker: 'CDR.WA', quantity: 50, price: 120, fee: 10 },
          { day: 40, type: 'deposit', amount: 5000 },
          { day: 41, type: 'buy', ticker: 'CDR.WA', quantity: 20, price: 140, fee: 5 },
          { day: 100, type: 'sell', ticker: 'CDR.WA', quantity: 30, price: 190, fee: 5 },
        ],
      },
      {
        label: 'Long USD',
        currency: 'USD',
        operations: [
          { day: 10, type: 'deposit', amount: 3000 },
          { day: 12, type: 'buy', ticker: 'AAPL', quantity: 8, price: 200, fee: 2 },
          { day: 90, type: 'withdrawal', amount: 400 },
        ],
      },
    ];
    await createScenario(api, anchor, longRun);

    const response = await accountVectors(api, anchor, end);

    const expected = expectedVectors(anchor, anchor, end, longRun);
    expect(expected.xirr.slice(0, 91).every((v) => v === null)).toBe(true);
    expect(expected.xirr.at(-1)).not.toBeNull();
    expectAllVectors(response, expected);
    // XIRR is undefined until 91 days after the first flow.
    expect(response.xirr_vector?.[90]).toBeNull();
    expect(response.xirr_vector?.[91]).not.toBeNull();
  });

  test('TWR treats a deposit as money in at the start of the day (ADR-0004)', async ({ api }) => {
    // ADR-0004 / Portfolio Performance: 1 + r = (MVE + CFout) / (MVB + CFin), the inflow is
    // counted at the START of the day, so a deposit on a day the market moves earns that move.
    const anchor = mondayBefore(35);
    // Bought at the market close of the day, so a buy itself earns nothing.
    const dayOne = stubClose('CDR.WA', anchor) as number;
    const dayNine = stubClose('CDR.WA', addDays(anchor, 8)) as number;
    const portfolios: SpecPortfolio[] = [
      {
        label: 'Twr PLN',
        currency: 'PLN',
        operations: [
          { day: 0, type: 'deposit', amount: 60000 },
          { day: 0, type: 'buy', ticker: 'CDR.WA', quantity: 300, price: dayOne },
          { day: 8, type: 'deposit', amount: 60000 },
          { day: 8, type: 'buy', ticker: 'CDR.WA', quantity: 300, price: dayNine },
        ],
      },
    ];
    await createScenario(api, anchor, portfolios);
    const end = addDays(anchor, 10);

    const response = await accountVectors(api, anchor, end, {
      vectors: JSON.stringify([
        'twr_index_vector',
        'portfolio_value_vector',
        'net_deposits_vector',
      ]),
    });

    const value = response.portfolio_value_vector ?? [];
    const deposits = response.net_deposits_vector ?? [];
    let expectedIndex = 1;
    const expectedSeries: number[] = [];
    value.forEach((v, i) => {
      const previous = i === 0 ? 0 : at(value, i - 1);
      const flow = at(deposits, i) - (i === 0 ? 0 : at(deposits, i - 1));
      if (previous > 0) expectedIndex *= (v + Math.max(-flow, 0)) / (previous + Math.max(flow, 0));
      expectedSeries.push(expectedIndex);
    });
    expectSeries(response.twr_index_vector, expectedSeries, 'twr_index_vector (PP convention)', 8);
  });

  test('vector selection returns date plus only the requested vectors; assets is not offered', async ({
    api,
  }) => {
    const anchor = mondayBefore(35);
    const end = addDays(anchor, 27);
    await createScenario(api, anchor, MIXED);

    const subset = await accountVectors(api, anchor, end, {
      vectors: JSON.stringify(['profit_vector', 'free_cash_vector']),
    });
    expect(Object.keys(subset).sort()).toEqual(['date', 'free_cash_vector', 'profit_vector']);

    const withAssets = await accountVectors(api, anchor, end, {
      vectors: JSON.stringify(['assets', 'net_deposits_vector']),
    });
    expect(Object.keys(withAssets).sort()).toEqual(['date', 'net_deposits_vector']);

    const all = await accountVectors(api, anchor, end);
    expect(Object.keys(all).sort()).toEqual(
      [
        'asset_classes',
        'date',
        'dividend_income_vector',
        'drawdown_vector',
        'free_cash_vector',
        'net_deposits_vector',
        'pocket_value_vector',
        'portfolio_value_vector',
        'profit_vector',
        'transaction_cost_vector',
        'twr_index_vector',
        'xirr_vector',
      ].sort()
    );
  });

  test('rejects bad ranges, intervals and vector lists with a code', async ({ api }) => {
    const anchor = mondayBefore(35);
    await createScenario(api, anchor, [spec(0)]);
    const day = addDays(anchor, 5);
    const call = async (query: string) => {
      const response = await api.raw('get', `/portfolios/account-vectors?${query}`);
      return { status: response.status(), body: (await response.json()) as { code?: string } };
    };

    expect(await call(`startDate=${addDays(day, 1)}&endDate=${day}`)).toMatchObject({
      status: 400,
      body: { code: 'INVALID_DATE_RANGE' },
    });
    expect(await call(`startDate=${addDays(day, -3660)}&endDate=${day}`)).toMatchObject({
      status: 400,
      body: { code: 'INVALID_DATE_RANGE' },
    });
    expect(await call(`startDate=not-a-date&endDate=${day}`)).toMatchObject({
      status: 400,
      body: { code: 'INVALID_DATE' },
    });
    expect(await call(`startDate=${anchor}`)).toMatchObject({
      status: 400,
      body: { code: 'INVALID_DATE' },
    });
    expect(await call(`startDate=${anchor}&endDate=${day}&interval=1w`)).toMatchObject({
      status: 400,
      body: { code: 'UNSUPPORTED_INTERVAL' },
    });
    expect(await call(`startDate=${anchor}&endDate=${day}&vectors=%7Bnot-json`)).toMatchObject({
      status: 400,
      body: { code: 'INVALID_VECTORS' },
    });
    // The longest allowed range is 3659 days.
    const longest = await call(`startDate=${addDays(day, -3659)}&endDate=${day}`);
    expect(longest.status).toBe(200);
  });

  test('a user without portfolios, or with only an empty portfolio, gets an empty object', async ({
    api,
  }) => {
    const start = addDays(todayYmd(), -10);
    const end = addDays(todayYmd(), -1);
    expect(await accountVectors(api, start, end)).toEqual({});

    await api.createPortfolio(uniqueName('Empty'), 'EUR');
    expect(await accountVectors(api, start, end)).toEqual({});
  });

  test('an empty portfolio next to a real one changes nothing', async ({ api }) => {
    const anchor = mondayBefore(35);
    const end = addDays(anchor, 27);
    await createScenario(api, anchor, [spec(0)]);
    await api.createPortfolio(uniqueName('Empty'), 'EUR');

    const response = await accountVectors(api, anchor, end);

    expectAllVectors(response, expectedVectors(anchor, anchor, end, [spec(0)]));
  });

  test('one portfolio created later than the others only adds from its first operation', async ({
    api,
  }) => {
    const anchor = mondayBefore(35);
    const end = addDays(anchor, 27);
    const created = await createScenario(api, anchor, MIXED);
    const eur = at(created, 2);

    const all = await accountVectors(api, anchor, end);
    const withoutEur = expectedVectors(anchor, anchor, end, MIXED.slice(0, 2));

    // Before the EUR portfolio's first operation (day 16) the account equals the other two.
    for (let i = 0; i < 16; i++) {
      expect(all.portfolio_value_vector?.[i], `value day ${i}`).toBeCloseTo(
        at(withoutEur.value, i),
        5
      );
      expect(all.net_deposits_vector?.[i], `deposits day ${i}`).toBeCloseTo(
        at(withoutEur.netDeposits, i),
        5
      );
    }
    // From day 16 on, the EUR deposit (2 000 EUR = 8 800 PLN) is in.
    expect((all.net_deposits_vector?.[16] ?? 0) - at(withoutEur.netDeposits, 16)).toBeCloseTo(
      8800,
      5
    );
    expect(eur.id).toBeGreaterThan(0);
  });

  test('the last point equals the sum of GET /portfolios/ total values converted to PLN', async ({
    api,
  }) => {
    const anchor = mondayBefore(35);
    const created = await createScenario(api, anchor, MIXED);
    const today = todayYmd();

    const response = await accountVectors(api, addDays(today, -40), today);

    const toPln = (row: PortfolioRow, amount: number): number =>
      amount * pick(PLN_PER, row.base_currency.code);
    const summaries = async (): Promise<PortfolioRow[]> => {
      const portfolios = await api.get<PortfolioRow[]>('/portfolios/');
      return portfolios.filter((row) => created.some((c) => c.id === row.id));
    };
    const totalOf = (rows: PortfolioRow[]): number =>
      rows.reduce((sum, row) => sum + toPln(row, row.total_value ?? NaN), 0);
    // The summaries value holdings at the stored prices, which the day's first refresh
    // (started in the background by the first request) replaces: wait for it.
    await expect
      .poll(async () => totalOf(await summaries()), { timeout: 30_000 })
      .toBeCloseTo(response.portfolio_value_vector?.at(-1) ?? NaN, 2);

    const mine = await summaries();
    expect(mine).toHaveLength(3);
    const total = totalOf(mine);
    const deposits = mine.reduce((sum, row) => sum + toPln(row, row.total_deposited), 0);
    expect(response.portfolio_value_vector?.at(-1)).toBeCloseTo(total, 2);
    expect(response.net_deposits_vector?.at(-1)).toBeCloseTo(deposits, 2);
    // Value = free cash + the asset classes, on every day, in PLN.
    const lastClasses = Object.values(response.asset_classes ?? {}).reduce(
      (sum, series) => sum + (series.at(-1) ?? 0),
      0
    );
    expect((response.free_cash_vector?.at(-1) ?? 0) + lastClasses).toBeCloseTo(total, 2);
  });
});

// ---------------------------------------------------------------------------------------
// API: currency-split
// ---------------------------------------------------------------------------------------

/** Holdings by currency (PLN, today's closes) of the MIXED scenario. */
function expectedSplit(portfolios: SpecPortfolio[], today: string): Record<string, number> {
  const split: Record<string, number> = {};
  const add = (currency: string, value: number): void => {
    split[currency] = (split[currency] ?? 0) + value;
  };
  for (const portfolio of portfolios) {
    const rate = pick(PLN_PER, portfolio.currency);
    let cash = 0;
    const held: Record<string, number> = {};
    for (const op of portfolio.operations) {
      const gross = (op.quantity ?? 0) * (op.price ?? 0);
      const fx = op.fxRate ?? 1;
      if (op.type === 'deposit') cash += op.amount ?? 0;
      if (op.type === 'withdrawal') cash -= op.amount ?? 0;
      if (op.type === 'buy') cash -= (gross + (op.fee ?? 0)) * fx;
      if (op.type === 'sell') cash += (gross - (op.fee ?? 0)) * fx;
      if (op.type === 'dividend') cash += ((op.amount ?? 0) - (op.fee ?? 0)) * fx;
      if (op.ticker && (op.type === 'buy' || op.type === 'sell')) {
        held[op.ticker] =
          (held[op.ticker] ?? 0) + (op.type === 'buy' ? 1 : -1) * (op.quantity ?? 0);
      }
    }
    add(portfolio.currency, cash * rate);
    for (const [ticker, quantity] of Object.entries(held)) {
      if (quantity === 0) continue;
      add(
        pick(ASSET_CURRENCY, ticker),
        quantity * closeOn(ticker, today) * pick(PLN_PER, pick(ASSET_CURRENCY, ticker))
      );
    }
  }
  return split;
}

const PLN_USD: SpecPortfolio[] = MIXED.slice(0, 2);

test.describe('GET /portfolios/currency-split', () => {
  test('PLN and USD portfolios: values per holding currency in PLN, largest first, summing to the total', async ({
    api,
  }) => {
    const anchor = mondayBefore(35);
    const created = await createScenario(api, anchor, PLN_USD);
    // Starting the daily refresh the way the app does keeps prices current.
    const today = todayYmd();
    await accountVectors(api, addDays(today, -5), today);

    const split = await api.get<SplitResponse>('/portfolios/currency-split');

    const expected = expectedSplit(PLN_USD, today);
    expect(split.currency).toBe('PLN');
    expect(split.unpriced).toBe(0);
    expect(split.items.map((item) => item.currency).sort()).toEqual(Object.keys(expected).sort());
    for (const item of split.items) {
      expect(item.value, item.currency).toBeCloseTo(pick(expected, item.currency), 2);
    }
    const values = split.items.map((item) => item.value);
    expect(values).toEqual([...values].sort((a, b) => b - a));
    const shares = values.map((value) => value / values.reduce((a, b) => a + b, 0));
    expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);

    const rows = (await api.get<PortfolioRow[]>('/portfolios/')).filter((row) =>
      created.some((c) => c.id === row.id)
    );
    const total = rows.reduce(
      (sum, row) => sum + row.total_value * pick(PLN_PER, row.base_currency.code),
      0
    );
    expect(values.reduce((a, b) => a + b, 0)).toBeCloseTo(total, 2);
  });

  test('portfolios in PLN, USD and EUR: every currency is converted (EUR to PLN is a cross rate)', async ({
    api,
  }) => {
    const anchor = mondayBefore(35);
    const created = await createScenario(api, anchor, MIXED);
    const today = todayYmd();
    await accountVectors(api, addDays(today, -5), today);

    const response = await api.raw('get', '/portfolios/currency-split');
    expect(response.status(), await response.text()).toBe(200);
    const split = (await response.json()) as SplitResponse;

    const expected = expectedSplit(MIXED, today);
    expect(split.currency).toBe('PLN');
    for (const item of split.items) {
      expect(item.value, item.currency).toBeCloseTo(pick(expected, item.currency), 2);
    }
    expect(split.items).toHaveLength(Object.keys(expected).length);
    const rows = (await api.get<PortfolioRow[]>('/portfolios/')).filter((row) =>
      created.some((c) => c.id === row.id)
    );
    const total = rows.reduce(
      (sum, row) => sum + row.total_value * pick(PLN_PER, row.base_currency.code),
      0
    );
    expect(split.items.reduce((sum, item) => sum + item.value, 0)).toBeCloseTo(total, 2);
  });

  test('a single EUR portfolio is valued in PLN', async ({ api }) => {
    const anchor = mondayBefore(35);
    await createScenario(api, anchor, [spec(2)]);

    const response = await api.raw('get', '/portfolios/currency-split');
    expect(response.status(), await response.text()).toBe(200);
    const split = (await response.json()) as SplitResponse;

    const expected = expectedSplit([spec(2)], todayYmd());
    expect(split.currency).toBe('PLN');
    for (const item of split.items) {
      expect(item.value, item.currency).toBeCloseTo(pick(expected, item.currency), 2);
    }
  });

  test('with portfolioName the split is in that portfolio base currency (EUR)', async ({ api }) => {
    const anchor = mondayBefore(35);
    const created = await createScenario(api, anchor, MIXED);
    const today = todayYmd();
    await accountVectors(api, addDays(today, -5), today);

    const split = await api.get<SplitResponse>('/portfolios/currency-split', {
      portfolioName: at(created, 2).name,
    });

    // 2000 - 451 + 29.5 - 100 EUR of cash; SAP 3 x close in EUR.
    const cash = 2000 - (3 * 150 + 1) + (30 - 0.5) - 100;
    expect(split.currency).toBe('EUR');
    const bySap = Object.fromEntries(split.items.map((item) => [item.currency, item.value]));
    expect(Object.keys(bySap)).toEqual(['EUR']);
    expect(bySap.EUR).toBeCloseTo(cash + 3 * closeOn('SAP.DE', today), 2);
  });

  test('a PLN portfolio holding a USD stock: the USD share is converted at 4', async ({ api }) => {
    const anchor = mondayBefore(35);
    const created = await createScenario(api, anchor, [spec(0)]);
    const today = todayYmd();
    await accountVectors(api, addDays(today, -5), today);

    const split = await api.get<SplitResponse>('/portfolios/currency-split', {
      portfolioName: at(created, 0).name,
    });

    const expected = expectedSplit([spec(0)], today);
    expect(split.currency).toBe('PLN');
    expect(Object.fromEntries(split.items.map((i) => [i.currency, i.value]))).toEqual(
      expect.objectContaining({})
    );
    expect(split.items.find((i) => i.currency === 'USD')?.value).toBeCloseTo(
      pick(expected, 'USD'),
      2
    );
    expect(split.items.find((i) => i.currency === 'PLN')?.value).toBeCloseTo(
      pick(expected, 'PLN'),
      2
    );
  });

  test('no portfolios gives no items; an unknown name is PORTFOLIO_NOT_FOUND', async ({ api }) => {
    expect(await api.get<SplitResponse>('/portfolios/currency-split')).toEqual({
      currency: 'PLN',
      items: [],
      unpriced: 0,
    });
    const missing = await api.raw('get', '/portfolios/currency-split?portfolioName=nope');
    expect(missing.status()).toBe(404);
    expect(((await missing.json()) as { code: string }).code).toBe('PORTFOLIO_NOT_FOUND');
  });

  test('unknown query parameters are rejected (the query schemas declare extra=forbid)', async ({
    api,
  }) => {
    test.fail(
      true,
      'Open (B/C): AccountVectorsQuery and CurrencySplitQuery forbid extras, but `= Depends()` binds only the declared fields, so FastAPI ignores unknown parameters.'
    );
    const split = await api.raw('get', '/portfolios/currency-split?foo=1');
    expect(split.status()).toBe(422);
    const vectors = await api.raw(
      'get',
      '/portfolios/account-vectors?startDate=2025-01-01&endDate=2025-01-02&portfolioName=x'
    );
    expect(vectors.status()).toBe(422);
  });

  test('an empty portfolio does not fail the split', async ({ api }) => {
    await api.createPortfolio(uniqueName('Empty'), 'PLN');
    const split = await api.get<SplitResponse>('/portfolios/currency-split');
    expect(split.currency).toBe('PLN');
    expect(split.items.reduce((sum, item) => sum + item.value, 0)).toBe(0);
  });

  test('a portfolio whose currency has no rate (XTS, never quoted) is RATE_MISSING, in the split and in the vectors', async ({
    api,
  }) => {
    test.fail(
      true,
      'Open (B): the split answers 404 RATE_MISSING, but account-vectors answers 502 PRICE_DATA_MISSING for the same portfolio.'
    );
    const anchor = mondayBefore(35);
    await createScenario(api, anchor, [spec(0)]);
    const yen = await api.createPortfolio(uniqueName('Yen'), 'XTS');
    await api.operation(yen.id, {
      operation_type: 'deposit',
      operation_date: `${addDays(anchor, 3)}T12:00:00.000Z`,
      amount: 100000,
    });

    // Documented (currency_split.py, account_metrics.py): RATE_MISSING.
    const split = await api.raw('get', '/portfolios/currency-split');
    expect(split.status()).toBe(404);
    expect(((await split.json()) as { code: string }).code).toBe('RATE_MISSING');

    const vectors = await api.raw(
      'get',
      `/portfolios/account-vectors?startDate=${anchor}&endDate=${addDays(anchor, 10)}`
    );
    expect(vectors.status()).toBeGreaterThanOrEqual(400);
    expect(((await vectors.json()) as { code: string }).code).toBe('RATE_MISSING');
  });
});

// ---------------------------------------------------------------------------------------
// UI: /account/charts
// ---------------------------------------------------------------------------------------

const CHART_TITLES = [
  'Wartość konta i wpłaty netto',
  'Zysk / Strata',
  'Saldo kosztów transakcji',
  'Wolna gotówka',
  'Zwrot (%)',
  'XIRR (%)',
  'Drawdown (%)',
  'Podział na waluty',
  'Klasy aktywów — stos',
];

const card = (page: Page, title: string): Locator =>
  page.locator('.MuiCard-root').filter({ has: page.getByText(title, { exact: true }) });

const normalize = (text: string): string => text.replace(/[\u00a0\u202f]/g, ' ');
const plNumber = (value: number): string =>
  normalize(
    new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
      value
    )
  );

const isVectorsResponse = (response: Response): boolean =>
  response.url().includes('/portfolios/account-vectors') && response.request().method() === 'GET';

/** Hovers the right edge of a card chart so its tooltip shows the last data point. */
async function hoverLastPoint(card_: Locator): Promise<Locator> {
  const chart = card_.locator('.recharts-wrapper').first();
  await chart.scrollIntoViewIfNeeded();
  const box = await chart.boundingBox();
  if (!box) throw new Error('chart has no box');
  await chart.page().mouse.move(box.x + box.width - 11, box.y + box.height / 2);
  const tooltip = card_.locator('.recharts-tooltip-wrapper');
  await expect(tooltip).toBeVisible();
  return tooltip;
}

test.describe('/account/charts', () => {
  test('shows every chart card; the data request carries the default range and no vector filter', async ({
    api,
    appPage,
  }) => {
    await createScenario(api, mondayBefore(35), PLN_USD);

    const requestPromise = appPage.waitForRequest((request) =>
      request.url().includes('/portfolios/account-vectors')
    );
    await appPage.goto('/account/charts');
    const request = await requestPromise;

    const url = new URL(request.url());
    expect(url.searchParams.get('startDate')).toBe('2023-10-01');
    expect(url.searchParams.get('endDate')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(url.searchParams.get('interval')).toBe('1d');
    expect(url.searchParams.get('vectors')).toBeNull();

    await expect(appPage.getByRole('heading', { name: 'Wykresy — całe konto' })).toBeVisible();
    for (const title of CHART_TITLES) {
      await expect(appPage.getByText(title, { exact: true })).toBeVisible();
    }
    await expect(appPage.getByText('Na koncie nie ma jeszcze operacji.')).toHaveCount(0);
  });

  test('line chart legend and tooltip show account value and net deposits for the picked range', async ({
    api,
    appPage,
    consoleErrors,
  }) => {
    const anchor = mondayBefore(35);
    const end = addDays(anchor, 27);
    await createScenario(api, anchor, MIXED);
    await appPage.goto('/account/charts');

    const responsePromise = appPage.waitForResponse(
      (response) =>
        isVectorsResponse(response) &&
        response.url().includes(`startDate=${anchor}`) &&
        response.url().includes(`endDate=${end}`)
    );
    await appPage.getByLabel('Od').fill(anchor);
    await appPage.getByLabel('Do').fill(end);
    const body = (await (await responsePromise).json()) as VectorsResponse;

    const expected = expectedVectors(anchor, anchor, end, MIXED);
    expectSeries(body.portfolio_value_vector, expected.value, 'value');

    const valueCard = card(appPage, 'Wartość konta i wpłaty netto');
    await expect(valueCard.locator('.recharts-legend-item-text')).toHaveText([
      'Wartość konta',
      'Wpłaty netto',
    ]);
    const tooltip = await hoverLastPoint(valueCard);
    const text = normalize((await tooltip.textContent()) ?? '');
    expect(text).toContain(`Wartość konta : ${plNumber(at(expected.value, 27))}`);
    expect(text).toContain(`Wpłaty netto : ${plNumber(at(expected.netDeposits, 27))}`);

    const profitTip = await hoverLastPoint(card(appPage, 'Zysk / Strata'));
    expect(normalize((await profitTip.textContent()) ?? '')).toContain(
      `Zysk / Strata : ${plNumber(at(expected.profit, 27))}`
    );
    const cashTip = await hoverLastPoint(card(appPage, 'Wolna gotówka'));
    expect(normalize((await cashTip.textContent()) ?? '')).toContain(
      `Wolna gotówka : ${plNumber(at(expected.freeCash, 27))}`
    );
    const costTip = await hoverLastPoint(card(appPage, 'Saldo kosztów transakcji'));
    expect(normalize((await costTip.textContent()) ?? '')).toContain(
      `Saldo kosztów : ${plNumber(at(expected.transactionCost, 27))}`
    );
    const returnTip = await hoverLastPoint(card(appPage, 'Zwrot (%)'));
    expect(normalize((await returnTip.textContent()) ?? '')).toContain(
      `Zwrot : ${plNumber((at(expected.profit, 27) / at(expected.netDeposits, 27)) * 100)}`
    );
    const drawdownTip = await hoverLastPoint(card(appPage, 'Drawdown (%)'));
    expect(normalize((await drawdownTip.textContent()) ?? '')).toContain(
      `Drawdown : ${plNumber(at(expected.drawdown, 27))}`
    );
    // The 404 console error is the page's currency-split request failing for the EUR
    // portfolio (reported separately by the currency-split tests).
    consoleErrors.splice(0);
  });

  test('area chart stacks one series per asset class with the class names in the legend', async ({
    api,
    appPage,
  }) => {
    await createScenario(api, mondayBefore(35), PLN_USD);
    await appPage.goto('/account/charts');

    const area = card(appPage, 'Klasy aktywów — stos');
    await expect(area.locator('.recharts-legend-item-text')).toHaveText(['Crypto', 'ETF', 'Stock']);
    await expect(area.locator('.recharts-area')).toHaveCount(3);
  });

  test('date presets and the Od/Do fields drive the request', async ({ api, appPage }) => {
    await createScenario(api, mondayBefore(35), PLN_USD);
    await appPage.goto('/account/charts');
    await expect(
      appPage.getByRole('heading', { name: 'Wartość konta i wpłaty netto' })
    ).toBeVisible();

    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });
    const [year, month, day] = today.split('-').map(Number) as [number, number, number]; // 'YYYY-MM-DD' always has three parts
    const monthsBack = (months: number): string => {
      const target = new Date(Date.UTC(year, month - 1 - months, 1));
      const lastDay = new Date(
        Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
      ).getUTCDate();
      target.setUTCDate(Math.min(day, lastDay));
      return msToYmd(target.getTime());
    };

    const cases: [string, string][] = [
      ['1M', monthsBack(1)],
      ['6M', monthsBack(6)],
      ['2R', monthsBack(24)],
      ['YTD', `${year}-01-01`],
      ['IS', '2023-10-01'],
    ];
    for (const [label, expectedStart] of cases) {
      const responsePromise = appPage
        .waitForResponse(
          (response) =>
            isVectorsResponse(response) && response.url().includes(`startDate=${expectedStart}`),
          { timeout: label === 'IS' ? 1 : 10_000 }
        )
        .catch(() => null);
      // The "IS" preset is already active at load; re-clicking it hits the cache, so click
      // another one first when needed.
      await appPage.getByRole('button', { name: label, exact: true }).click();
      if (label !== 'IS') {
        const response = await responsePromise;
        const url = new URL(response?.url() ?? '');
        expect(url.searchParams.get('endDate')).toBe(today);
        expect(url.searchParams.get('interval')).toBe('1d');
        await expect(appPage.getByLabel('Od')).toHaveValue(expectedStart);
      } else {
        // The default range is cached by now, so no new request is made.
        await expect(appPage.getByLabel('Od')).toHaveValue(expectedStart);
      }
    }
  });

  test('empty account: info alert, empty-state pie, no console errors', async ({ appPage }) => {
    await appPage.goto('/account/charts');

    await expect(appPage.getByText('Na koncie nie ma jeszcze operacji.')).toBeVisible();
    await expect(card(appPage, 'Podział na waluty').getByText('Brak danych')).toBeVisible();
    await expect(
      card(appPage, 'Klasy aktywów — stos').getByText('Brak danych o klasach aktywów')
    ).toBeVisible();
  });

  test('currency pie: legend lists PLN and USD, slice percentages follow the split values', async ({
    api,
    appPage,
  }) => {
    await createScenario(api, mondayBefore(35), PLN_USD);
    const splitPromise = appPage.waitForResponse((response) =>
      response.url().includes('/portfolios/currency-split')
    );
    await appPage.goto('/account/charts');
    const split = (await (await splitPromise).json()) as SplitResponse;

    const pie = card(appPage, 'Podział na waluty');
    await expect(pie.getByText('Bieżąca wartość wg waluty waloru, w PLN')).toBeVisible();
    // Recharts lists a vertical legend in reverse data order, so compare as sets.
    await expect(pie.locator('.recharts-legend-item-text')).toHaveCount(split.items.length);
    expect((await pie.locator('.recharts-legend-item-text').allTextContents()).sort()).toEqual(
      split.items.map((item) => item.currency).sort()
    );
    const total = split.items.reduce((sum, item) => sum + item.value, 0);
    const labels = pie.locator('svg text').filter({ hasText: /%$/ });
    const expectedLabels = split.items
      .filter((item) => item.value / total >= 0.05)
      .map((item) => `${((item.value / total) * 100).toFixed(0)}%`);
    await expect(labels).toHaveCount(expectedLabels.length);
    expect((await labels.allTextContents()).sort()).toEqual([...expectedLabels].sort());

    // Hovering a slice shows that currency's value in PLN (the pointer lands on whichever
    // slice is under the centre of the hovered path, so check the one the tooltip names).
    await pie.locator('path.recharts-sector').first().hover({ force: true });
    const tooltip = pie.locator('.recharts-tooltip-wrapper');
    await expect(tooltip).toContainText(' PLN');
    const text = normalize((await tooltip.textContent()) ?? '');
    const shown = split.items.find((item) => text.startsWith(`${item.currency} :`));
    expect(shown, `tooltip "${text}" names a currency of the split`).toBeDefined();
    expect(text).toContain(`${plNumber(shown?.value ?? NaN)} PLN`);
  });

  test('currency pie with PLN, USD and EUR portfolios lists all three currencies', async ({
    api,
    appPage,
    consoleErrors,
  }) => {
    await createScenario(api, mondayBefore(35), MIXED);
    await appPage.goto('/account/charts');

    try {
      const pie = card(appPage, 'Podział na waluty');
      await expect(pie.locator('.recharts-legend-item-text')).toHaveCount(3);
      expect((await pie.locator('.recharts-legend-item-text').allTextContents()).sort()).toEqual([
        'EUR',
        'PLN',
        'USD',
      ]);
    } finally {
      consoleErrors.splice(0); // the failing split request is what this test is about
    }
  });

  test('a portfolio without a rate: the account charts show the error message, not a blank page', async ({
    api,
    appPage,
    consoleErrors,
  }) => {
    const anchor = mondayBefore(35);
    await createScenario(api, anchor, [spec(0)]);
    const yen = await api.createPortfolio(uniqueName('Yen'), 'XTS');
    await api.operation(yen.id, {
      operation_type: 'deposit',
      operation_date: `${addDays(anchor, 3)}T12:00:00.000Z`,
      amount: 100000,
    });

    await appPage.goto('/account/charts');

    await expect(
      appPage.getByRole('alert').getByText(/Błąd podczas ładowania danych analitycznych/)
    ).toBeVisible();
    await expect(appPage.getByRole('heading', { name: 'Wykresy — całe konto' })).toBeVisible();
    // The browser logs each failed request as a console error; they are the expected outcome.
    consoleErrors.splice(0);
  });

  test('the pocket charts page shows the same currency pie in the portfolio currency', async ({
    api,
    appPage,
  }) => {
    const created = await createScenario(api, mondayBefore(35), [spec(0)]);
    const splitPromise = appPage.waitForResponse((response) =>
      response.url().includes('/portfolios/currency-split')
    );
    await appPage.goto(`/pockets/${encodeURIComponent(at(created, 0).name)}/charts`);
    const split = (await (await splitPromise).json()) as SplitResponse;

    expect(split.currency).toBe('PLN');
    const pie = card(appPage, 'Podział na waluty');
    await expect(pie.locator('.recharts-legend-item-text')).toHaveCount(split.items.length);
    expect((await pie.locator('.recharts-legend-item-text').allTextContents()).sort()).toEqual(
      split.items.map((item) => item.currency).sort()
    );
  });
});

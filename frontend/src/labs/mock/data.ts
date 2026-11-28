/**
 * LABS — deterministic demo-data generator.
 *
 * Everything here is fictional (seeded RNG) but consistent: prices → operations → FIFO lots →
 * dividends → daily valuation → TWR/drawdown. Every mockup works without the backend and all
 * screens show the same numbers.
 */

// ---------------------------------------------------------------- RNG
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(rnd: () => number) {
  const u = Math.max(rnd(), 1e-9);
  const v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
export function seeded(seed: number) {
  const r = mulberry32(seed);
  return { next: r, gauss: () => gauss(r) };
}

// ---------------------------------------------------------------- Calendar
export const TODAY = '2026-11-27';
const START = '2023-01-02';

function buildDays(): string[] {
  const out: string[] = [];
  const d = new Date(START + 'T00:00:00Z');
  const end = new Date(TODAY + 'T00:00:00Z');
  while (d <= end) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}
export const DAYS = buildDays();
export const dayIndex: Record<string, number> = Object.fromEntries(DAYS.map((d, i) => [d, i]));

// ---------------------------------------------------------------- Currencies
export type Ccy = 'PLN' | 'EUR' | 'USD';

function fxPath(seed: number, start: number, vol: number, target: number): number[] {
  const g = seeded(seed);
  const out: number[] = [];
  let x = start;
  for (let i = 0; i < DAYS.length; i++) {
    x = x + (target - x) * 0.004 + x * vol * g.gauss();
    out.push(x);
  }
  return out;
}
export const FX: Record<Ccy, number[]> = {
  PLN: DAYS.map(() => 1),
  EUR: fxPath(11, 4.69, 0.0028, 4.27),
  USD: fxPath(12, 4.38, 0.0045, 3.66),
};
export const fxNow = (c: Ccy) => FX[c][DAYS.length - 1];

// ---------------------------------------------------------------- Assets
export type AssetClass = 'Akcje' | 'ETF' | 'Obligacje';
export interface Asset {
  ticker: string;
  name: string;
  ccy: Ccy;
  cls: AssetClass;
  sector: string;
  country: string;
  start: number;
  mu: number; // roczny dryf
  sigma: number; // roczna zmienność
  dps?: number; // dywidenda na akcję (rocznie, w walucie waloru)
  divMonths?: number[]; // miesiące wypłat (1-12)
  isin: string;
}

export const ASSETS: Asset[] = [
  { ticker: 'CDR', name: 'CD Projekt', ccy: 'PLN', cls: 'Akcje', sector: 'Gry', country: 'Polska', start: 112, mu: 0.16, sigma: 0.36, dps: 1, divMonths: [6], isin: 'PLOPTTC00011' },
  { ticker: 'PKO', name: 'PKO Bank Polski', ccy: 'PLN', cls: 'Akcje', sector: 'Finanse', country: 'Polska', start: 37, mu: 0.15, sigma: 0.26, dps: 3.3, divMonths: [7], isin: 'PLPKO0000016' },
  { ticker: 'PZU', name: 'PZU', ccy: 'PLN', cls: 'Akcje', sector: 'Finanse', country: 'Polska', start: 35, mu: 0.14, sigma: 0.2, dps: 3.0, divMonths: [9], isin: 'PLPZU0000011' },
  { ticker: 'KGH', name: 'KGHM', ccy: 'PLN', cls: 'Akcje', sector: 'Surowce', country: 'Polska', start: 120, mu: 0.08, sigma: 0.34, dps: 1, divMonths: [8], isin: 'PLKGHM000017' },
  { ticker: 'DNP', name: 'Dino Polska', ccy: 'PLN', cls: 'Akcje', sector: 'Handel', country: 'Polska', start: 380, mu: 0.02, sigma: 0.3, isin: 'PLDINPL00011' },
  { ticker: 'VWCE', name: 'Vanguard FTSE All-World', ccy: 'EUR', cls: 'ETF', sector: 'Globalny', country: 'Świat', start: 95, mu: 0.12, sigma: 0.14, isin: 'IE00BK5BQT80' },
  { ticker: 'EUNL', name: 'iShares Core MSCI World', ccy: 'EUR', cls: 'ETF', sector: 'Globalny', country: 'Świat', start: 72, mu: 0.13, sigma: 0.14, isin: 'IE00B4L5Y983' },
  { ticker: 'IS3N', name: 'iShares Core MSCI EM IMI', ccy: 'EUR', cls: 'ETF', sector: 'Rynki wschodzące', country: 'Rynki wschodzące', start: 27, mu: 0.07, sigma: 0.16, isin: 'IE00BKM4GZ66' },
  { ticker: 'SXR8', name: 'iShares Core S&P 500', ccy: 'EUR', cls: 'ETF', sector: 'Globalny', country: 'USA', start: 380, mu: 0.15, sigma: 0.15, isin: 'IE00B5BMR087' },
  { ticker: 'AAPL', name: 'Apple', ccy: 'USD', cls: 'Akcje', sector: 'Technologia', country: 'USA', start: 130, mu: 0.1, sigma: 0.25, dps: 0.96, divMonths: [2, 5, 8, 11], isin: 'US0378331005' },
  { ticker: 'MSFT', name: 'Microsoft', ccy: 'USD', cls: 'Akcje', sector: 'Technologia', country: 'USA', start: 240, mu: 0.11, sigma: 0.24, dps: 3.0, divMonths: [3, 6, 9, 12], isin: 'US5949181045' },
  { ticker: 'NVDA', name: 'NVIDIA', ccy: 'USD', cls: 'Akcje', sector: 'Technologia', country: 'USA', start: 15, mu: 0.34, sigma: 0.45, dps: 0.04, divMonths: [3, 6, 9, 12], isin: 'US67066G1040' },
  { ticker: 'KO', name: 'Coca-Cola', ccy: 'USD', cls: 'Akcje', sector: 'Dobra podstawowe', country: 'USA', start: 62, mu: 0.06, sigma: 0.15, dps: 1.94, divMonths: [4, 7, 10, 12], isin: 'US1912161007' },
  { ticker: 'JNJ', name: 'Johnson & Johnson', ccy: 'USD', cls: 'Akcje', sector: 'Ochrona zdrowia', country: 'USA', start: 170, mu: 0.03, sigma: 0.16, dps: 4.9, divMonths: [3, 6, 9, 12], isin: 'US4781601046' },
  { ticker: 'EDO0434', name: 'Obligacje EDO 10-letnie', ccy: 'PLN', cls: 'Obligacje', sector: 'Skarb Państwa', country: 'Polska', start: 100, mu: 0.068, sigma: 0.0, isin: 'PL0000116800' },
];
export const assetByTicker: Record<string, Asset> = Object.fromEntries(ASSETS.map((a) => [a.ticker, a]));

// Common market factors so that correlations and beta look realistic.
function factor(seed: number): number[] {
  const g = seeded(seed);
  return DAYS.map(() => g.gauss());
}
const F_US = factor(901);
const F_PL = factor(902).map((x, i) => 0.35 * F_US[i] + Math.sqrt(1 - 0.35 ** 2) * x);
const F_EM = factor(903).map((x, i) => 0.5 * F_US[i] + Math.sqrt(1 - 0.25) * x);
const F_GLOBAL = F_US.map((x, i) => 0.85 * x + 0.3 * F_EM[i]);

function loading(a: Asset): [number[], number] {
  if (a.cls === 'ETF') return a.ticker === 'IS3N' ? [F_EM, 0.85] : a.ticker === 'SXR8' ? [F_US, 0.95] : [F_GLOBAL, 0.9];
  if (a.ccy === 'PLN') return [F_PL, 0.6];
  return [F_US, 0.6];
}

function pricePath(a: Asset, seed: number): number[] {
  const g = seeded(seed);
  const [fac, rho] = loading(a);
  const out: number[] = [];
  let p = a.start;
  const dt = 1 / 252;
  for (let i = 0; i < DAYS.length; i++) {
    const z = rho * fac[i] + Math.sqrt(1 - rho * rho) * g.gauss();
    if (i > 0) p = p * Math.exp((a.mu - 0.5 * a.sigma * a.sigma) * dt + a.sigma * Math.sqrt(dt) * z);
    out.push(a.cls === 'Obligacje' ? p : Math.round(p * 100) / 100);
  }
  return out;
}
export const PRICES: Record<string, number[]> = Object.fromEntries(
  ASSETS.map((a, i) => [a.ticker, pricePath(a, 100 + i * 7)]),
);
export const priceNow = (t: string) => PRICES[t][DAYS.length - 1];

// ---------------------------------------------------------------- Benchmarks
export interface Benchmark {
  id: string;
  name: string;
  series: number[]; // indeks w PLN, start = 100
}
function benchPath(fac: number[], seed: number, mu: number, sigma: number, fx?: number[]): number[] {
  const g = seeded(seed);
  const raw: number[] = [];
  let p = 100;
  const dt = 1 / 252;
  for (let i = 0; i < DAYS.length; i++) {
    const z = 0.97 * fac[i] + Math.sqrt(1 - 0.97 ** 2) * g.gauss();
    if (i > 0) p = p * Math.exp((mu - 0.5 * sigma * sigma) * dt + sigma * Math.sqrt(dt) * z);
    raw.push(fx ? (p * fx[i]) / fx[0] : p);
  }
  return raw;
}
export const BENCHMARKS: Benchmark[] = [
  { id: 'wig20tr', name: 'WIG20 TR', series: benchPath(F_PL, 501, 0.13, 0.21) },
  { id: 'sp500', name: 'S&P 500 (w PLN)', series: benchPath(F_US, 502, 0.14, 0.16, FX.USD) },
  { id: 'msciworld', name: 'MSCI World (w PLN)', series: benchPath(F_GLOBAL, 503, 0.12, 0.14, FX.EUR) },
];

// Sample CPI inflation (yearly rates) as a daily index starting at 100
const CPI_YEARLY: Record<number, number> = { 2023: 0.114, 2024: 0.037, 2025: 0.041, 2026: 0.029 };
export const CPI_INDEX: number[] = DAYS.map(() => 0);
{
  let idx = 100;
  for (let i = 0; i < DAYS.length; i++) {
    const y = Number(DAYS[i].slice(0, 4));
    idx *= Math.pow(1 + CPI_YEARLY[y], 1 / 252);
    CPI_INDEX[i] = idx;
  }
}

// ---------------------------------------------------------------- Portfolios
export interface Portfolio {
  id: string;
  name: string;
  ccy: Ccy;
  broker: string;
  color: string;
  monthly: number; // miesięczna wpłata w walucie portfela
  initial: number;
  targets: Record<string, number>; // docelowe wagi
}
export const PORTFOLIOS: Portfolio[] = [
  { id: 'gpw', name: 'mBank — Akcje GPW', ccy: 'PLN', broker: 'mBank', color: '#0a7a6f', monthly: 900, initial: 20000, targets: { CDR: 0.25, PKO: 0.25, PZU: 0.2, KGH: 0.15, DNP: 0.15 } },
  { id: 'etf', name: 'XTB — ETF (DCA)', ccy: 'EUR', broker: 'XTB', color: '#3b6fd8', monthly: 700, initial: 12000, targets: { VWCE: 0.4, EUNL: 0.2, SXR8: 0.25, IS3N: 0.15 } },
  { id: 'usa', name: 'XTB — Akcje USA', ccy: 'USD', broker: 'XTB', color: '#c2410c', monthly: 800, initial: 16000, targets: { AAPL: 0.2, MSFT: 0.25, NVDA: 0.15, KO: 0.2, JNJ: 0.2 } },
  { id: 'ike', name: 'IKE — Obligacje skarbowe', ccy: 'PLN', broker: 'PKO BP', color: '#7c3aed', monthly: 0, initial: 30000, targets: { EDO0434: 1 } },
];
export const portfolioById: Record<string, Portfolio> = Object.fromEntries(PORTFOLIOS.map((p) => [p.id, p]));

// ---------------------------------------------------------------- Operations
export type OpType = 'deposit' | 'withdrawal' | 'buy' | 'sell' | 'dividend' | 'fee' | 'interest';
export interface Operation {
  id: number;
  date: string;
  portfolioId: string;
  type: OpType;
  ticker?: string;
  qty?: number;
  price?: number;
  amount: number; // w walucie portfela (dodatnie = wpływ gotówki)
  fee: number;
  ccy: Ccy;
  note?: string;
  tags?: string[];
}
export interface Lot {
  id: number;
  portfolioId: string;
  ticker: string;
  date: string;
  qty: number; // pozostało
  qtyInitial: number;
  price: number; // waluta waloru
  fxAtBuy: number; // kurs waluty waloru do PLN
}
export interface RealizedSale {
  date: string;
  portfolioId: string;
  ticker: string;
  qty: number;
  proceedsPLN: number;
  costPLN: number;
  gainPLN: number;
}

const NOTES: Record<string, string> = {
  'CDR-sell': 'Realizacja zysku przed wynikami kwartalnymi — za duży udział w portfelu.',
  'KGH-sell': 'Cięcie straty, teza o miedzi się nie broni.',
  'NVDA-sell': 'Rebalans: NVDA urosła do 30% portfela USA.',
  'PKO-sell': 'Częściowa realizacja zysku po dywidendzie — banki za ciężkie w portfelu GPW.',
};

function priceOn(t: string, i: number) {
  return PRICES[t][i];
}

interface Sim {
  operations: Operation[];
  lots: Lot[];
  realized: RealizedSale[];
  // daily series (PLN)
  value: number[];
  netDeposits: number[];
  dividendsCum: number[];
  feesCum: number[];
  perPortfolio: Record<string, { value: number[]; netDeposits: number[] }>;
  cash: Record<string, number>;
}

function simulate(): Sim {
  const rnd = seeded(4242);
  const ops: Operation[] = [];
  const lots: Lot[] = [];
  const realized: RealizedSale[] = [];
  let opId = 1;
  let lotId = 1;
  const cash: Record<string, number> = Object.fromEntries(PORTFOLIOS.map((p) => [p.id, 0]));
  const qty: Record<string, Record<string, number>> = Object.fromEntries(PORTFOLIOS.map((p) => [p.id, {}]));
  const per: Record<string, { value: number[]; netDeposits: number[] }> = Object.fromEntries(
    PORTFOLIOS.map((p) => [p.id, { value: [], netDeposits: [] }]),
  );
  const netDepLocal: Record<string, number> = Object.fromEntries(PORTFOLIOS.map((p) => [p.id, 0]));
  const netDepPLN: Record<string, number> = Object.fromEntries(PORTFOLIOS.map((p) => [p.id, 0]));
  const value: number[] = [];
  const netDeposits: number[] = [];
  const dividendsCum: number[] = [];
  const feesCum: number[] = [];
  let divCum = 0;
  let feeCum = 0;
  let lastMonth = '';
  const sells: Record<string, { portfolioId: string; ticker: string; frac: number }> = {
    '2024-07-15': { portfolioId: 'gpw', ticker: 'CDR', frac: 0.35 },
    '2025-03-10': { portfolioId: 'gpw', ticker: 'KGH', frac: 0.5 },
    '2025-09-08': { portfolioId: 'usa', ticker: 'NVDA', frac: 0.3 },
    '2026-04-13': { portfolioId: 'gpw', ticker: 'PKO', frac: 0.25 },
  };

  const buy = (p: Portfolio, t: string, i: number, budget: number) => {
    const a = assetByTicker[t];
    const px = priceOn(t, i);
    const fx = FX[a.ccy][i] / FX[p.ccy][i];
    const unitCostInP = px * fx;
    const fee = a.cls === 'Obligacje' ? 0 : Math.max(budget * 0.0019, p.ccy === 'PLN' ? 3 : 1);
    let q = Math.floor((budget - fee) / unitCostInP);
    if (a.cls === 'Obligacje') q = Math.floor(budget / px);
    if (q <= 0) return;
    const amount = q * unitCostInP + fee;
    cash[p.id] -= amount;
    qty[p.id][t] = (qty[p.id][t] ?? 0) + q;
    ops.push({ id: opId++, date: DAYS[i], portfolioId: p.id, type: 'buy', ticker: t, qty: q, price: px, amount: -amount, fee, ccy: p.ccy });
    lots.push({ id: lotId++, portfolioId: p.id, ticker: t, date: DAYS[i], qty: q, qtyInitial: q, price: px, fxAtBuy: FX[a.ccy][i] });
    feeCum += fee * FX[p.ccy][i];
  };

  for (let i = 0; i < DAYS.length; i++) {
    const day = DAYS[i];
    const month = day.slice(0, 7);
    const newMonth = month !== lastMonth;
    lastMonth = month;

    // Deposits and buys (first trading day of the month)
    if (newMonth) {
      for (const p of PORTFOLIOS) {
        const isFirst = i === 0;
        let dep = isFirst ? p.initial : p.monthly;
        if (!isFirst && p.id === 'ike' && month.endsWith('-01')) dep = 6000; // roczna wpłata IKE
        if (dep <= 0) continue;
        if (!isFirst && rnd.next() < 0.08) dep = Math.round(dep * 2.5); // premia / bonus
        cash[p.id] += dep;
        netDepLocal[p.id] += dep;
        netDepPLN[p.id] += dep * FX[p.ccy][i];
        ops.push({ id: opId++, date: day, portfolioId: p.id, type: 'deposit', amount: dep, fee: 0, ccy: p.ccy, note: dep > p.monthly * 2 && !isFirst ? 'Premia roczna → dodatkowa wpłata' : undefined });
        // buy by underweight
        const targets = Object.entries(p.targets);
        if (isFirst) {
          for (const [t, w] of targets) buy(p, t, i, dep * w * 0.98);
        } else {
          // buy the most underweight asset
          const vals = targets.map(([t, w]) => {
            const a = assetByTicker[t];
            const v = (qty[p.id][t] ?? 0) * priceOn(t, i) * (FX[a.ccy][i] / FX[p.ccy][i]);
            return { t, w, v };
          });
          const tot = vals.reduce((s, x) => s + x.v, 0) + cash[p.id];
          vals.sort((x, y) => x.v / tot - x.w - (y.v / tot - y.w));
          buy(p, vals[0].t, i, cash[p.id] * 0.97);
        }
      }
    }

    // Sales (FIFO)
    const s = sells[day];
    if (s) {
      const p = portfolioById[s.portfolioId];
      const a = assetByTicker[s.ticker];
      let toSell = Math.floor((qty[p.id][s.ticker] ?? 0) * s.frac);
      const px = priceOn(s.ticker, i);
      const fxNowI = FX[a.ccy][i];
      const proceedsP = toSell * px * (fxNowI / FX[p.ccy][i]);
      const fee = Math.max(proceedsP * 0.0019, 3);
      let costPLN = 0;
      const sold = toSell;
      for (const lot of lots.filter((l) => l.portfolioId === p.id && l.ticker === s.ticker && l.qty > 0)) {
        if (toSell <= 0) break;
        const take = Math.min(lot.qty, toSell);
        lot.qty -= take;
        toSell -= take;
        costPLN += take * lot.price * lot.fxAtBuy;
      }
      qty[p.id][s.ticker] -= sold;
      cash[p.id] += proceedsP - fee;
      feeCum += fee * FX[p.ccy][i];
      const proceedsPLN = sold * px * fxNowI - fee * FX[p.ccy][i];
      realized.push({ date: day, portfolioId: p.id, ticker: s.ticker, qty: sold, proceedsPLN, costPLN, gainPLN: proceedsPLN - costPLN });
      ops.push({ id: opId++, date: day, portfolioId: p.id, type: 'sell', ticker: s.ticker, qty: sold, price: px, amount: proceedsP - fee, fee, ccy: p.ccy, note: NOTES[`${s.ticker}-sell`], tags: ['decyzja'] });
    }

    // Dividends (15th of the payout month or the next trading day)
    const dom = Number(day.slice(8, 10));
    const prevDom = i > 0 && DAYS[i - 1].slice(0, 7) === month ? Number(DAYS[i - 1].slice(8, 10)) : 0;
    if (dom >= 15 && prevDom < 15) {
      const m = Number(day.slice(5, 7));
      for (const p of PORTFOLIOS) {
        for (const [t, q] of Object.entries(qty[p.id])) {
          const a = assetByTicker[t];
          if (!a.dps || !a.divMonths?.includes(m) || q <= 0) continue;
          const gross = (q * a.dps) / a.divMonths.length;
          const net = gross * 0.81; // podatek 19% (uproszczenie)
          const inP = net * (FX[a.ccy][i] / FX[p.ccy][i]);
          cash[p.id] += inP;
          divCum += net * FX[a.ccy][i];
          ops.push({ id: opId++, date: day, portfolioId: p.id, type: 'dividend', ticker: t, amount: inP, fee: 0, ccy: p.ccy });
        }
      }
    }

    // Daily valuation
    let total = 0;
    let depTotal = 0;
    for (const p of PORTFOLIOS) {
      let v = cash[p.id] * FX[p.ccy][i];
      for (const [t, q] of Object.entries(qty[p.id])) {
        const a = assetByTicker[t];
        v += q * (a.cls === 'Obligacje' ? priceOn(t, i) : priceOn(t, i)) * FX[a.ccy][i];
      }
      per[p.id].value.push(v);
      per[p.id].netDeposits.push(netDepPLN[p.id]);
      total += v;
      depTotal += netDepPLN[p.id];
    }
    value.push(total);
    netDeposits.push(depTotal);
    dividendsCum.push(divCum);
    feesCum.push(feeCum);
  }

  return { operations: ops, lots, realized, value, netDeposits, dividendsCum, feesCum, perPortfolio: per, cash };
}

const SIM = simulate();
export const OPERATIONS = SIM.operations;
export const LOTS = SIM.lots;
export const REALIZED = SIM.realized;
export const CASH = SIM.cash;

// ---------------------------------------------------------------- Series and metrics
export interface SeriesPoint {
  date: string;
  value: number;
  netDeposits: number;
  profit: number;
  twr: number; // skumulowany, %
  drawdown: number; // %
  index: number; // TWR jako indeks 100
}

export function buildSeries(value: number[], netDeposits: number[]): SeriesPoint[] {
  const out: SeriesPoint[] = [];
  let idx = 100;
  let peak = 100;
  for (let i = 0; i < value.length; i++) {
    if (i > 0) {
      const cf = netDeposits[i] - netDeposits[i - 1];
      const base = value[i - 1] + cf;
      const r = base > 0 ? value[i] / base - 1 : 0;
      idx *= 1 + r;
    }
    peak = Math.max(peak, idx);
    out.push({
      date: DAYS[i],
      value: value[i],
      netDeposits: netDeposits[i],
      profit: value[i] - netDeposits[i],
      twr: idx - 100,
      drawdown: (idx / peak - 1) * 100,
      index: idx,
    });
  }
  return out;
}

export const ACCOUNT_SERIES = buildSeries(SIM.value, SIM.netDeposits);
export const PORTFOLIO_SERIES: Record<string, SeriesPoint[]> = Object.fromEntries(
  PORTFOLIOS.map((p) => [p.id, buildSeries(SIM.perPortfolio[p.id].value, SIM.perPortfolio[p.id].netDeposits)]),
);
export const DIVIDENDS_CUM = SIM.dividendsCum;
export const FEES_CUM = SIM.feesCum;

export function sliceByRange<T extends { date: string }>(s: T[], range: string): T[] {
  if (range === 'MAX') return s;
  const end = new Date(TODAY + 'T00:00:00Z');
  const from = new Date(end);
  if (range === '1M') from.setUTCMonth(from.getUTCMonth() - 1);
  else if (range === '3M') from.setUTCMonth(from.getUTCMonth() - 3);
  else if (range === '6M') from.setUTCMonth(from.getUTCMonth() - 6);
  else if (range === '1Y') from.setUTCFullYear(from.getUTCFullYear() - 1);
  else if (range === '3Y') from.setUTCFullYear(from.getUTCFullYear() - 3);
  else if (range === 'YTD') from.setUTCMonth(0, 1);
  const f = from.toISOString().slice(0, 10);
  return s.filter((p) => p.date >= f);
}

/** Keep every N-th point — lighter charts. */
export function thin<T>(s: T[], max = 260): T[] {
  if (s.length <= max) return s;
  const step = Math.ceil(s.length / max);
  return s.filter((_, i) => i % step === 0 || i === s.length - 1);
}

// ---------------------------------------------------------------- Positions (as of today)
export interface Position {
  portfolioId: string;
  ticker: string;
  name: string;
  cls: AssetClass;
  sector: string;
  country: string;
  ccy: Ccy;
  qty: number;
  price: number;
  avgCost: number; // waluta waloru
  valuePLN: number;
  costPLN: number;
  unrealizedPLN: number;
  unrealizedPct: number;
  priceEffectPLN: number;
  fxEffectPLN: number;
  dayChangePct: number;
  monthChangePct: number;
  ytdChangePct: number;
  weight: number; // udział w całym koncie
  dividendsPLN: number;
}

function pctChange(t: string, back: number) {
  const s = PRICES[t];
  const n = s.length - 1;
  return (s[n] / s[Math.max(0, n - back)] - 1) * 100;
}
const ytdIndex = DAYS.findIndex((d) => d >= TODAY.slice(0, 4) + '-01-01');

function buildPositions(): Position[] {
  const n = DAYS.length - 1;
  const map = new Map<string, Position>();
  for (const lot of LOTS) {
    if (lot.qty <= 0) continue;
    const key = `${lot.portfolioId}:${lot.ticker}`;
    const a = assetByTicker[lot.ticker];
    const px = priceNow(lot.ticker);
    const fxN = FX[a.ccy][n];
    let pos = map.get(key);
    if (!pos) {
      pos = {
        portfolioId: lot.portfolioId, ticker: a.ticker, name: a.name, cls: a.cls, sector: a.sector, country: a.country, ccy: a.ccy,
        qty: 0, price: px, avgCost: 0, valuePLN: 0, costPLN: 0, unrealizedPLN: 0, unrealizedPct: 0, priceEffectPLN: 0, fxEffectPLN: 0,
        dayChangePct: pctChange(a.ticker, 1), monthChangePct: pctChange(a.ticker, 21),
        ytdChangePct: (px / PRICES[a.ticker][ytdIndex] - 1) * 100, weight: 0, dividendsPLN: 0,
      };
      map.set(key, pos);
    }
    pos.qty += lot.qty;
    pos.costPLN += lot.qty * lot.price * lot.fxAtBuy;
    pos.avgCost += lot.qty * lot.price;
    pos.priceEffectPLN += lot.qty * (px - lot.price) * lot.fxAtBuy;
    pos.fxEffectPLN += lot.qty * px * (fxN - lot.fxAtBuy);
  }
  const positions = [...map.values()];
  for (const p of positions) {
    const a = assetByTicker[p.ticker];
    p.avgCost = p.avgCost / p.qty;
    p.valuePLN = p.qty * p.price * FX[a.ccy][n];
    p.unrealizedPLN = p.valuePLN - p.costPLN;
    p.unrealizedPct = (p.unrealizedPLN / p.costPLN) * 100;
  }
  for (const op of OPERATIONS) {
    if (op.type !== 'dividend' || !op.ticker) continue;
    const p = map.get(`${op.portfolioId}:${op.ticker}`);
    if (p) p.dividendsPLN += op.amount * FX[op.ccy][dayIndex[op.date]];
  }
  const total = positions.reduce((s, p) => s + p.valuePLN, 0) + cashPLN();
  for (const p of positions) p.weight = (p.valuePLN / total) * 100;
  return positions.sort((a, b) => b.valuePLN - a.valuePLN);
}
export function cashPLN() {
  return PORTFOLIOS.reduce((s, p) => s + CASH[p.id] * fxNow(p.ccy), 0);
}
export const POSITIONS = buildPositions();

export const SUMMARY = (() => {
  const last = ACCOUNT_SERIES[ACCOUNT_SERIES.length - 1];
  const prev = ACCOUNT_SERIES[ACCOUNT_SERIES.length - 2];
  const dividends = DIVIDENDS_CUM[DIVIDENDS_CUM.length - 1];
  const fees = FEES_CUM[FEES_CUM.length - 1];
  const realized = REALIZED.reduce((s, r) => s + r.gainPLN, 0);
  const priceEffect = POSITIONS.reduce((s, p) => s + p.priceEffectPLN, 0);
  const fxEffect = POSITIONS.reduce((s, p) => s + p.fxEffectPLN, 0);
  const years = DAYS.length / 252;
  return {
    value: last.value,
    netDeposits: last.netDeposits,
    profit: last.profit,
    dayChange: last.value - prev.value - (last.netDeposits - prev.netDeposits),
    dayChangePct: ((last.index / prev.index) - 1) * 100,
    twr: last.twr,
    twrAnnual: (Math.pow(last.index / 100, 1 / years) - 1) * 100,
    xirr: xirr(),
    dividends,
    fees,
    realized,
    priceEffect,
    fxEffect,
    cash: cashPLN(),
    maxDrawdown: Math.min(...ACCOUNT_SERIES.map((s) => s.drawdown)),
  };
})();

// ---------------------------------------------------------------- XIRR
export function xirrOf(flows: { t: number; amount: number }[]): number | null {
  // t in years; amount: deposits negative, final value positive
  let r = 0.1;
  for (let k = 0; k < 100; k++) {
    let f = 0;
    let df = 0;
    for (const c of flows) {
      const d = Math.pow(1 + r, c.t);
      f += c.amount / d;
      df += (-c.t * c.amount) / (d * (1 + r));
    }
    if (Math.abs(df) < 1e-12) return null;
    const nr = r - f / df;
    if (!isFinite(nr)) return null;
    if (Math.abs(nr - r) < 1e-9) return nr * 100;
    r = Math.max(nr, -0.99);
  }
  return r * 100;
}
function xirr(): number {
  const flows: { t: number; amount: number }[] = [];
  for (let i = 0; i < ACCOUNT_SERIES.length; i++) {
    const cf = i === 0 ? ACCOUNT_SERIES[0].netDeposits : ACCOUNT_SERIES[i].netDeposits - ACCOUNT_SERIES[i - 1].netDeposits;
    if (Math.abs(cf) > 0.01) flows.push({ t: i / 252, amount: -cf });
  }
  const last = ACCOUNT_SERIES[ACCOUNT_SERIES.length - 1];
  flows.push({ t: (ACCOUNT_SERIES.length - 1) / 252, amount: last.value });
  return xirrOf(flows) ?? 0;
}

// ---------------------------------------------------------------- Helpers
export function monthlyReturns(series: SeriesPoint[]): { year: number; month: number; ret: number }[] {
  const out: { year: number; month: number; ret: number }[] = [];
  let startIdx = series[0].index;
  let cur = series[0].date.slice(0, 7);
  for (let i = 1; i < series.length; i++) {
    const m = series[i].date.slice(0, 7);
    if (m !== cur) {
      out.push({ year: Number(cur.slice(0, 4)), month: Number(cur.slice(5, 7)), ret: (series[i - 1].index / startIdx - 1) * 100 });
      startIdx = series[i - 1].index;
      cur = m;
    }
  }
  const last = series[series.length - 1];
  out.push({ year: Number(cur.slice(0, 4)), month: Number(cur.slice(5, 7)), ret: (last.index / startIdx - 1) * 100 });
  return out;
}

export function dailyReturns(series: { index: number }[]): number[] {
  const r: number[] = [];
  for (let i = 1; i < series.length; i++) r.push(series[i].index / series[i - 1].index - 1);
  return r;
}
export function assetDailyReturns(t: string, last = 252): number[] {
  const s = PRICES[t].slice(-last - 1);
  return s.slice(1).map((p, i) => p / s[i] - 1);
}
export function stdev(a: number[]) {
  const m = a.reduce((s, x) => s + x, 0) / a.length;
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
}
export function mean(a: number[]) {
  return a.reduce((s, x) => s + x, 0) / a.length;
}
export function correlation(a: number[], b: number[]) {
  const ma = mean(a);
  const mb = mean(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return num / Math.sqrt(da * db);
}

export const OP_LABEL: Record<OpType, string> = {
  deposit: 'Wpłata', withdrawal: 'Wypłata', buy: 'Kupno', sell: 'Sprzedaż', dividend: 'Dywidenda', fee: 'Opłata', interest: 'Odsetki',
};

export const PALETTE = ['#0a7a6f', '#3b6fd8', '#c2410c', '#7c3aed', '#ca8a04', '#db2777', '#0891b2', '#65a30d', '#9333ea', '#ea580c', '#0d9488', '#4f46e5', '#be123c', '#15803d', '#a16207'];

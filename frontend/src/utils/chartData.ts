/**
 * Turns the column-oriented vectors of `/portfolio-vectors` and `/account-vectors`
 * (one array per metric, aligned with `date`) into the row-oriented data Recharts reads.
 * A missing value is null (a gap in the line), never 0.
 */
import type { PocketVectorsResponse } from '../types/api';
import { dropZeroSeries } from './portfolioSeries';

export type ChartValue = number | null;
export type ChartRow = { date: string } & Record<string, string | ChartValue>;

const valueAt = (vector: ReadonlyArray<number | null> | undefined, index: number): ChartValue =>
  vector?.[index] ?? null;

/** Cash-flow and value metrics, one row per day. */
export function buildTimeSeries(vectors: PocketVectorsResponse | undefined): ChartRow[] {
  if (!vectors?.date) return [];
  return vectors.date.map((date, i) => ({
    date,
    pocket_value: valueAt(vectors.pocket_value_vector, i),
    profit: valueAt(vectors.profit_vector, i),
    net_deposits: valueAt(vectors.net_deposits_vector, i),
    transaction_cost: valueAt(vectors.transaction_cost_vector, i),
    free_cash: valueAt(vectors.free_cash_vector, i),
    dividend_income: valueAt(vectors.dividend_income_vector, i),
  }));
}

/**
 * Cumulative return in percent: the time-weighted index of the range (1.0 = its start)
 * as a percent, the same return (ADR-0004) the portfolio card, the list and the
 * comparison show - not the profit over deposits, which depends on when money came in.
 */
export function buildReturnSeries(vectors: PocketVectorsResponse | undefined): ChartRow[] {
  if (!vectors?.date || !vectors.twr_index_vector) return [];
  const percents = indexToPercent(vectors.twr_index_vector);
  return vectors.date.map((date, i) => ({ date, return_percent: percents[i] ?? null }));
}

/** XIRR and drawdown per day; a null day has no value (drawn as a gap). */
export function buildRiskSeries(vectors: PocketVectorsResponse | undefined): ChartRow[] {
  if (!vectors?.date) return [];
  return vectors.date.map((date, i) => ({
    date,
    drawdown: valueAt(vectors.drawdown_vector, i),
    xirr: valueAt(vectors.xirr_vector, i),
  }));
}

/** Value and net deposits on one chart, keyed by the labels shown in the legend. */
export function buildValueVsDepositsSeries(
  vectors: PocketVectorsResponse | undefined,
  valueLabel: string,
  depositsLabel = 'Wpłaty netto'
): ChartRow[] {
  if (!vectors?.date) return [];
  return vectors.date.map((date, i) => ({
    date,
    [valueLabel]: valueAt(vectors.pocket_value_vector, i),
    [depositsLabel]: valueAt(vectors.net_deposits_vector, i),
  }));
}

/** Stacked series (assets or asset classes) without the stacks that are zero throughout. */
export function buildStackSeries(
  dates: string[] | undefined,
  series: Record<string, number[]> | undefined
): { data: ChartRow[]; keys: string[] } {
  if (!dates || !series) return { data: [], keys: [] };
  const keys = dropZeroSeries(series);
  const data = dates.map((date, i) => {
    const row: ChartRow = { date };
    for (const key of keys) {
      row[key] = series[key]?.[i] ?? 0;
    }
    return row;
  });
  return { data, keys };
}

export interface DatedSeries {
  /** Data key of the series in the merged rows. */
  key: string;
  dates: string[];
  values: ReadonlyArray<number | null | undefined>;
}

/**
 * Merges series with their own date vectors into rows keyed by date, sorted by date.
 * A series has no value (null) on a day it does not cover, so series of different
 * ranges line up on the calendar instead of on their array index.
 */
export function mergeSeriesByDate(series: DatedSeries[]): ChartRow[] {
  const rows = new Map<string, ChartRow>();
  for (const { key, dates, values } of series) {
    dates.forEach((date, i) => {
      const row = rows.get(date) ?? { date };
      row[key] = values[i] ?? null;
      rows.set(date, row);
    });
  }
  const keys = series.map((s) => s.key);
  return [...rows.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((row) => {
      for (const key of keys) {
        if (!(key in row)) row[key] = null;
      }
      return row;
    });
}

/** TWR index (1.0 = start) as a cumulative return in percent; null stays null. */
export function indexToPercent(values: ReadonlyArray<number | null | undefined>): ChartValue[] {
  return values.map((value) => (value == null ? null : (value - 1) * 100));
}

/** The first day the value is positive, or null when it never is. */
export function firstPositiveDate(
  dates: string[] | undefined,
  values: ReadonlyArray<number | null | undefined> | undefined
): string | null {
  if (!dates || !values) return null;
  const index = values.findIndex((value) => value != null && value > 0);
  return index >= 0 ? (dates[index] ?? null) : null;
}

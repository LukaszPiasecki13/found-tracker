/**
 * Pure utility functions for portfolio chart data transformation.
 * No React, no side effects - purely functional data operations.
 */
import type { Position } from '../types/api';

/**
 * Filter a series of stacks (assets, asset_classes) to keep only those
 * with at least one value > 0 across the entire range.
 *
 * @param series - Record mapping stack names to value arrays
 * @returns Array of keys (stack names) that have at least one positive value
 */
export function dropZeroSeries(series: Record<string, number[]>): string[] {
  // `some` instead of `Math.max(...values)`: no argument-count limit on long ranges.
  return Object.entries(series)
    .filter(([, values]) => values.some((value) => value > 0))
    .map(([key]) => key);
}

/**
 * Build pie chart slices from portfolio positions and free cash.
 * Each position becomes a slice, plus optional "Cash" slice from free cash.
 *
 * @param positions - Position data mapping asset/class names to values
 * @param lastFreeCash - Last value from free_cash_vector (portfolio cash balance)
 * @returns Array of slices with name and value, where sum equals portfolio value
 */
export function pieSlices(
  positions: Record<string, number>,
  lastFreeCash: number
): Array<{ name: string; value: number }> {
  const slices: Array<{ name: string; value: number }> = [];

  // Add positions with a positive value; zero and negative values are skipped
  for (const [name, value] of Object.entries(positions)) {
    if (value > 0) {
      slices.push({ name, value });
    }
  }

  if (lastFreeCash > 0) {
    slices.push({ name: 'Gotówka', value: lastFreeCash });
  }

  return slices;
}

/** What the allocation reads of a position: a portfolio's or an account-wide one. */
export type AllocatedPosition = Pick<Position, 'asset' | 'market_value'>;

/** Sum of the positions' values (a missing value counts as 0) per key. */
function valueByKey(
  positions: AllocatedPosition[],
  keyOf: (position: AllocatedPosition) => string
) {
  const totals = new Map<string, number>();
  for (const position of positions) {
    const key = keyOf(position);
    totals.set(key, (totals.get(key) ?? 0) + (position.market_value ?? 0));
  }
  return Object.fromEntries(totals);
}

/**
 * Pie slices of the current structure by ticker; the cash is a slice of its own.
 *
 * @param positions - Positions with their market value in the portfolio currency
 * @param cash - Cash balance of the portfolio
 */
export function allocationByTicker(
  positions: AllocatedPosition[],
  cash: number
): Array<{ name: string; value: number }> {
  return pieSlices(
    valueByKey(positions, (position) => position.asset.ticker),
    cash
  );
}

/** Same as `allocationByTicker`, grouped by the name of the asset class. */
export function allocationByAssetClass(
  positions: AllocatedPosition[],
  cash: number
): Array<{ name: string; value: number }> {
  return pieSlices(
    valueByKey(positions, (position) => position.asset.asset_class.name),
    cash
  );
}

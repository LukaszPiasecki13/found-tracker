/**
 * Pure utility functions for portfolio chart data transformation.
 * No React, no side effects - purely functional data operations.
 */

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

/**
 * Return percentage from profit and net deposits, per day.
 * A day with deposits <= 0 or without a matching deposit value is null (a gap in
 * the chart). Vectors of different lengths never throw: one malformed answer must not
 * take the whole page down.
 *
 * @param profit - Array of profit values
 * @param deposits - Array of net deposit values
 * @returns Array of return percentages, as long as `profit`
 */
export function returnPercent(
  profit: number[],
  deposits: number[]
): (number | null)[] {
  return profit.map((p, idx) => {
    const d = deposits[idx];
    if (d == null || d <= 0 || p == null) return null;
    return (p / d) * 100;
  });
}

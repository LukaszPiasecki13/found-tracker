import dayjs from 'dayjs';

export const NO_VALUE = '—';

const LOCALE = 'pl-PL';

// Intl formatters are costly to build and these run for every table cell and chart tick.
const formatterCache = new Map<string, Intl.NumberFormat>();

const numberFormatter = (options: Intl.NumberFormatOptions): Intl.NumberFormat => {
  const key = JSON.stringify(options);
  let formatter = formatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(LOCALE, options);
    formatterCache.set(key, formatter);
  }
  return formatter;
};

/** A finite number, or null for null/undefined/'' and anything that is not a number. */
const toNumber = (value: number | string | null | undefined): number | null => {
  if (value == null || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/** Money with its currency. `code` shows the ISO code (100,00 EUR), `symbol` the
 *  locale symbol (100,00 zł). Asset-currency amounts use `code` (DEC-1). A missing value
 *  is "—", never 0; an unknown currency code still shows the amount with that code. */
export function formatMoney(
  value: number | string | null | undefined,
  currencyCode: string,
  display: 'symbol' | 'code' = 'symbol',
  fractionDigits = 2
): string {
  const amount = toNumber(value);
  if (amount == null) return NO_VALUE;
  try {
    return numberFormatter({
      style: 'currency',
      currency: currencyCode,
      currencyDisplay: display,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format(amount);
  } catch {
    // RangeError for a code Intl does not accept (empty, lowercase typo, ...).
    return `${formatNumber(amount, fractionDigits)} ${currencyCode}`.trim();
  }
}

/** Plain number with a fixed number of decimals, Polish separators. */
export function formatNumber(
  value: number | string | null | undefined,
  fractionDigits = 2
): string {
  const amount = toNumber(value);
  if (amount == null) return NO_VALUE;
  return numberFormatter({
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(amount);
}

/** Quantity of units: up to 8 decimals, no trailing zeros (10 → "10", 0.5 → "0,5"). */
export function formatQuantity(value: number | string | null | undefined): string {
  const amount = toNumber(value);
  if (amount == null) return NO_VALUE;
  return numberFormatter({ maximumFractionDigits: 8 }).format(amount);
}

/** Percent with a decimal comma and a fixed number of decimals: 12,50%. */
export function formatPlainPercent(
  value: number | string | null | undefined,
  fractionDigits = 2
): string {
  const amount = toNumber(value);
  if (amount == null) return NO_VALUE;
  return `${formatNumber(amount, fractionDigits)}%`;
}

/** Signed percent with two decimals: +1,23%, -4,50%. */
export function formatPercent(value: number | string | null | undefined): string {
  const amount = toNumber(value);
  if (amount == null) return NO_VALUE;
  return `${amount >= 0 ? '+' : ''}${formatPlainPercent(amount)}`;
}

/** Short axis label: 1.2M, 3.4k, 950. */
export function formatCompact(value: number): string {
  if (!Number.isFinite(value)) return '';
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return value.toFixed(0);
}

/** Axis label for a percent series. */
export function formatAxisPercent(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '';
  return formatPlainPercent(value, 1);
}

/** A date (`YYYY-MM-DD` or ISO timestamp) as DD.MM.YYYY. Parsed by dayjs, not `new Date`,
 *  so a date without time is not shifted by the UTC offset. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return NO_VALUE;
  const date = dayjs(value);
  return date.isValid() ? date.format('DD.MM.YYYY') : NO_VALUE;
}

/** Month axis tick: 3/24. */
export function formatAxisMonth(value: string | null | undefined): string {
  if (!value) return '';
  const date = dayjs(value);
  return date.isValid() ? date.format('M/YY') : '';
}

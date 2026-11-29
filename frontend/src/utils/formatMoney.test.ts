import { describe, expect, it } from 'vitest';
import {
  NO_VALUE,
  formatAxisMonth,
  formatAxisPercent,
  formatCompact,
  formatDate,
  formatMoney,
  formatNumber,
  formatPercent,
  formatPlainPercent,
  formatQuantity,
} from './formatMoney';

// Intl uses non-breaking spaces as separators; compare with plain ones.
const plain = (text: string) => text.replace(/\s/g, ' ');

describe('formatMoney', () => {
  it('formats with the currency symbol or code', () => {
    expect(plain(formatMoney(1234.5, 'PLN'))).toBe('1234,50 zł');
    expect(plain(formatMoney(12345.5, 'PLN'))).toBe('12 345,50 zł');
    expect(plain(formatMoney(100, 'EUR', 'code'))).toBe('100,00 EUR');
  });

  it('accepts numeric strings', () => {
    expect(plain(formatMoney('99.9', 'PLN'))).toBe('99,90 zł');
  });

  it('shows a dash, never 0, for a missing value', () => {
    expect(formatMoney(null, 'PLN')).toBe(NO_VALUE);
    expect(formatMoney(undefined, 'PLN')).toBe(NO_VALUE);
    expect(formatMoney('', 'PLN')).toBe(NO_VALUE);
    expect(formatMoney(Number.NaN, 'PLN')).toBe(NO_VALUE);
  });

  it('formats zero as zero', () => {
    expect(plain(formatMoney(0, 'PLN'))).toBe('0,00 zł');
  });

  it('does not throw for a currency code Intl rejects', () => {
    expect(plain(formatMoney(10, ''))).toBe('10,00');
    expect(plain(formatMoney(10, 'not-a-code'))).toBe('10,00 not-a-code');
  });

  it('can round to whole units for dashboard tiles', () => {
    expect(plain(formatMoney(1234.56, 'PLN', 'symbol', 0))).toBe('1235 zł');
  });
});

describe('number formatters', () => {
  it('formatNumber uses a decimal comma', () => {
    expect(formatNumber(1.5)).toBe('1,50');
    expect(formatNumber(null)).toBe(NO_VALUE);
  });

  it('formatQuantity drops trailing zeros', () => {
    expect(formatQuantity(10)).toBe('10');
    expect(formatQuantity(0.5)).toBe('0,5');
    expect(formatQuantity(0.12345678)).toBe('0,12345678');
    expect(formatQuantity(null)).toBe(NO_VALUE);
  });

  it('formatPercent shows the sign', () => {
    expect(formatPercent(1.234)).toBe('+1,23%');
    expect(formatPercent(-4.5)).toBe('-4,50%');
    expect(formatPercent(0)).toBe('+0,00%');
    expect(formatPercent(null)).toBe(NO_VALUE);
  });

  it('formatPlainPercent uses a decimal comma and no sign', () => {
    expect(formatPlainPercent(9.123)).toBe('9,12%');
    expect(formatPlainPercent(42.85, 1)).toBe('42,9%');
    expect(formatPlainPercent(null)).toBe(NO_VALUE);
  });

  it('formatCompact shortens axis values', () => {
    expect(formatCompact(1_500_000)).toBe('1.5M');
    expect(formatCompact(-2_500)).toBe('-2.5k');
    expect(formatCompact(950)).toBe('950');
    expect(formatCompact(Number.NaN)).toBe('');
  });

  it('formatAxisPercent leaves gaps empty', () => {
    expect(formatAxisPercent(12.345)).toBe('12,3%');
    expect(formatAxisPercent(null)).toBe('');
  });
});

describe('date formatters', () => {
  it('does not shift a date without time by the UTC offset', () => {
    expect(formatDate('2024-03-01')).toBe('01.03.2024');
    expect(formatDate('2024-12-31T23:30:00')).toBe('31.12.2024');
  });

  it('shows a dash for an empty or invalid date', () => {
    expect(formatDate(null)).toBe(NO_VALUE);
    expect(formatDate('not a date')).toBe(NO_VALUE);
  });

  it('formatAxisMonth gives month/year', () => {
    expect(formatAxisMonth('2024-03-15')).toBe('3/24');
    expect(formatAxisMonth('')).toBe('');
  });
});

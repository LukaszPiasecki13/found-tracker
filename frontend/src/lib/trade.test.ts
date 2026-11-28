import { describe, expect, it } from 'vitest';
import { parseDecimalInput, tradePreview, tradeTotals } from './trade';

describe('tradeTotals', () => {
  // Same formulas as backend ledger.py: (q * p ± fee) * fx_rate.
  it('adds the fee in the asset currency before converting a buy', () => {
    const totals = tradeTotals('buy', { quantity: 10, price: 100, fee: 5, fxRate: 4 });
    expect(totals.grossAssetCurrency).toBe(1000);
    expect(totals.netAssetCurrency).toBe(1005);
    expect(totals.totalPortfolioCurrency).toBe(4020);
  });

  it('takes the fee off in the asset currency before converting a sell', () => {
    const totals = tradeTotals('sell', { quantity: 10, price: 100, fee: 5, fxRate: 4 });
    expect(totals.netAssetCurrency).toBe(995);
    expect(totals.totalPortfolioCurrency).toBe(3980);
  });

  it('equals the plain sum when currencies match (rate 1)', () => {
    expect(
      tradeTotals('buy', { quantity: 2, price: 50, fee: 1, fxRate: 1 }).totalPortfolioCurrency
    ).toBe(101);
  });
});

describe('parseDecimalInput', () => {
  it.each([
    ['12.5', 12.5],
    ['12,5', 12.5],
    ['  7 ', 7],
    ['0', 0],
  ])('parses %j', (input, expected) => {
    expect(parseDecimalInput(input)).toBe(expected);
  });

  it.each(['', '   ', 'abc', '1e999', null, undefined])('rejects %j', (input) => {
    expect(parseDecimalInput(input)).toBeNull();
  });
});

describe('tradePreview', () => {
  const fields = { quantity: '10', price: '100', fee: '5', fxRate: '4' };

  it('returns the totals for valid input', () => {
    expect(tradePreview('buy', fields)?.totalPortfolioCurrency).toBe(4020);
  });

  it('treats an empty fee as no fee', () => {
    expect(tradePreview('sell', { ...fields, fee: '' })?.totalPortfolioCurrency).toBe(4000);
  });

  it.each([
    { quantity: '' },
    { price: '0' },
    { fxRate: '' },
    { fxRate: '0' },
    { fee: '-1' },
    { quantity: 'x' },
  ])('returns null for incomplete or invalid input %j', (override) => {
    expect(tradePreview('buy', { ...fields, ...override })).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import {
  allocationByAssetClass,
  allocationByTicker,
  dropZeroSeries,
  pieSlices,
} from './portfolioSeries';
import { accountPosition, asset, position } from '../test/factories';

describe('dropZeroSeries', () => {
  it('keeps only stacks with a positive value somewhere in the range', () => {
    expect(dropZeroSeries({ AAPL: [0, 10, 0], SOLD: [0, 0, 0], EMPTY: [] })).toEqual(['AAPL']);
  });

  it('handles long ranges without exceeding the argument limit', () => {
    const long = Array.from({ length: 300_000 }, (_, i) => (i === 299_999 ? 1 : 0));
    expect(dropZeroSeries({ long })).toEqual(['long']);
  });
});

describe('pieSlices', () => {
  it('adds the cash slice and skips non-positive positions', () => {
    expect(pieSlices({ AAPL: 100, GONE: 0, SHORT: -5 }, 50)).toEqual([
      { name: 'AAPL', value: 100 },
      { name: 'Gotówka', value: 50 },
    ]);
  });

  it('leaves the cash slice out when there is no cash', () => {
    expect(pieSlices({ AAPL: 100 }, 0)).toEqual([{ name: 'AAPL', value: 100 }]);
  });
});

const holdings = () => [
  position({ id: 1, asset: asset({ ticker: 'AAPL' }), market_value: 600 }),
  position({
    id: 2,
    asset: asset({ id: 4, ticker: 'MSFT', asset_class: { id: 1, name: 'Stock' } }),
    market_value: 300,
  }),
  position({
    id: 3,
    asset: asset({ id: 5, ticker: 'VWCE', asset_class: { id: 2, name: 'ETF' } }),
    market_value: 100,
  }),
];

describe('allocationByTicker', () => {
  it('gives each ticker a slice and the cash its own slice', () => {
    expect(allocationByTicker(holdings(), 50)).toEqual([
      { name: 'AAPL', value: 600 },
      { name: 'MSFT', value: 300 },
      { name: 'VWCE', value: 100 },
      { name: 'Gotówka', value: 50 },
    ]);
  });

  it('adds up positions of the same ticker', () => {
    const twice = [position({ id: 1, market_value: 100 }), position({ id: 2, market_value: 25 })];
    expect(allocationByTicker(twice, 0)).toEqual([{ name: 'AAPL', value: 125 }]);
  });

  it('is empty without positions and cash', () => {
    expect(allocationByTicker([], 0)).toEqual([]);
  });

  it('shows only the cash when there are no positions', () => {
    expect(allocationByTicker([], 75)).toEqual([{ name: 'Gotówka', value: 75 }]);
  });

  it('skips positions without a value and non-positive values', () => {
    const rows = [
      position({ id: 1, asset: asset({ ticker: 'NOVALUE' }), market_value: null }),
      position({ id: 2, asset: asset({ ticker: 'UNSET' }) }),
      position({ id: 3, asset: asset({ ticker: 'SHORT' }), market_value: -10 }),
      position({ id: 4, asset: asset({ ticker: 'GONE' }), market_value: 0 }),
      position({ id: 5, asset: asset({ ticker: 'OK' }), market_value: 10 }),
    ];
    expect(allocationByTicker(rows, -5)).toEqual([{ name: 'OK', value: 10 }]);
  });
});

describe('allocationByAssetClass', () => {
  it('sums the values per asset class and adds the cash slice', () => {
    expect(allocationByAssetClass(holdings(), 50)).toEqual([
      { name: 'Stock', value: 900 },
      { name: 'ETF', value: 100 },
      { name: 'Gotówka', value: 50 },
    ]);
  });

  it('handles an empty list and positions without a value', () => {
    expect(allocationByAssetClass([], 0)).toEqual([]);
    expect(allocationByAssetClass([position({ market_value: null })], 0)).toEqual([]);
  });

  it('drops a class whose total is not positive', () => {
    const rows = [position({ market_value: -3 })];
    expect(allocationByAssetClass(rows, 20)).toEqual([{ name: 'Gotówka', value: 20 }]);
  });
});

describe('allocation of account-wide positions', () => {
  it('accepts merged positions and groups them like portfolio ones', () => {
    const merged = [
      accountPosition({
        asset: asset({ ticker: 'AAPL', asset_class: { id: 1, name: 'Akcje' } }),
        market_value: 6000,
      }),
      accountPosition({
        asset_id: 4,
        asset: asset({ id: 4, ticker: 'VWCE', asset_class: { id: 2, name: 'ETF' } }),
        market_value: 3000,
      }),
      accountPosition({ asset_id: 5, asset: asset({ id: 5, ticker: 'ZERO' }), market_value: 0 }),
    ];

    expect(allocationByTicker(merged, 1000)).toEqual([
      { name: 'AAPL', value: 6000 },
      { name: 'VWCE', value: 3000 },
      { name: 'Gotówka', value: 1000 },
    ]);
    expect(allocationByAssetClass(merged, 0)).toEqual([
      { name: 'Akcje', value: 6000 },
      { name: 'ETF', value: 3000 },
    ]);
  });
});

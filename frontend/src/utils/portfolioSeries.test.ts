import { describe, expect, it } from 'vitest';
import { dropZeroSeries, pieSlices } from './portfolioSeries';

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

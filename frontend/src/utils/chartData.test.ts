import { describe, expect, it } from 'vitest';
import type { PocketVectorsResponse } from '../types/api';
import {
  buildReturnSeries,
  buildRiskSeries,
  buildStackSeries,
  buildTimeSeries,
  buildValueVsDepositsSeries,
  firstPositiveDate,
  indexToPercent,
  mergeSeriesByDate,
} from './chartData';

const vectors: PocketVectorsResponse = {
  date: ['2024-01-01', '2024-01-02'],
  assets: { AAPL: [100, 110], OLD: [0, 0] },
  asset_classes: { Akcje: [100, 110] },
  net_deposits_vector: [100, 100],
  transaction_cost_vector: [1, 1],
  profit_vector: [0, 10],
  free_cash_vector: [0, 0],
  pocket_value_vector: [100, 110],
  drawdown_vector: [0, -2],
  xirr_vector: [null, 12.5],
};

describe('buildTimeSeries', () => {
  it('turns columns into one row per day', () => {
    expect(buildTimeSeries(vectors)[1]).toEqual({
      date: '2024-01-02',
      pocket_value: 110,
      profit: 10,
      net_deposits: 100,
      transaction_cost: 1,
      free_cash: 0,
      dividend_income: null,
    });
  });

  it('is empty without data', () => {
    expect(buildTimeSeries(undefined)).toEqual([]);
  });
});

describe('derived series', () => {
  it('plots the time-weighted index as a cumulative return in percent', () => {
    const rows = buildReturnSeries({ ...vectors, twr_index_vector: [1, 1.1] });

    expect(rows.map((row) => row.return_percent)).toEqual([0, expect.closeTo(10, 9)]);
  });

  it('has no return chart without the index', () => {
    expect(buildReturnSeries({ ...vectors, twr_index_vector: undefined })).toEqual([]);
  });

  it('keeps null risk values as gaps', () => {
    expect(buildRiskSeries(vectors)[0]).toEqual({ date: '2024-01-01', drawdown: 0, xirr: null });
  });

  it('labels value and deposits for the legend', () => {
    expect(buildValueVsDepositsSeries(vectors, 'Wartość portfela')[1]).toEqual({
      date: '2024-01-02',
      'Wartość portfela': 110,
      'Wpłaty netto': 100,
    });
  });

  it('drops stacks that are zero throughout', () => {
    const { keys, data } = buildStackSeries(vectors.date, vectors.assets);
    expect(keys).toEqual(['AAPL']);
    expect(data[1]).toEqual({ date: '2024-01-02', AAPL: 110 });
  });
});

describe('mergeSeriesByDate', () => {
  it('lines series up by calendar date, not array index', () => {
    const rows = mergeSeriesByDate([
      { key: 'a', dates: ['2024-01-01', '2024-01-02', '2024-01-03'], values: [1, 2, 3] },
      { key: 'b', dates: ['2024-01-02', '2024-01-03'], values: [20, 30] },
    ]);
    expect(rows).toEqual([
      { date: '2024-01-01', a: 1, b: null },
      { date: '2024-01-02', a: 2, b: 20 },
      { date: '2024-01-03', a: 3, b: 30 },
    ]);
  });

  it('sorts by date', () => {
    const rows = mergeSeriesByDate([
      { key: 'a', dates: ['2024-02-01', '2024-01-01'], values: [2, 1] },
    ]);
    expect(rows.map((row) => row.date)).toEqual(['2024-01-01', '2024-02-01']);
  });
});

describe('helpers', () => {
  it('indexToPercent converts a TWR index to a cumulative return', () => {
    const [start, up, gap] = indexToPercent([1, 1.05, null]);
    expect(start).toBe(0);
    expect(up).toBeCloseTo(5);
    expect(gap).toBeNull();
  });

  it('firstPositiveDate finds the first valued day', () => {
    expect(firstPositiveDate(['d1', 'd2', 'd3'], [0, null, 5])).toBe('d3');
    expect(firstPositiveDate(['d1'], [0])).toBeNull();
    expect(firstPositiveDate(undefined, undefined)).toBeNull();
  });
});

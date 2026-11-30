import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ComparisonChartsView from './ComparisonChartsView';
import { currency, pocket } from '../../test/factories';

const mocks = vi.hoisted(() => ({
  useManyPocketVectors: vi.fn(),
  lines: [] as Record<string, unknown>[],
}));

vi.mock('../../hooks/usePocketVectors', () => ({
  useManyPocketVectors: mocks.useManyPocketVectors,
}));
vi.mock('./LineChartCard', () => ({
  default: (props: Record<string, unknown>) => {
    mocks.lines.push(props);
    return <div data-testid="card">{String(props.title)}</div>;
  },
}));

const vectors = {
  date: ['2024-01-01', '2024-01-02'],
  pocket_value_vector: [1, 2],
  profit_vector: [0, 1],
  twr_index_vector: [1, 1.1],
};

const pockets = [
  pocket({ id: 1, name: 'A' }),
  pocket({ id: 2, name: 'B' }),
  pocket({ id: 3, name: 'C' }),
];
const colorById = new Map([
  [1, '#111111'],
  [2, '#222222'],
  [3, '#333333'],
]);

const lineProps = (title: string) => mocks.lines.filter((p) => p.title === title).at(-1);

const renderView = (list = pockets, benchmarks: string[] = [], startDate = '2024-01-01') =>
  render(
    <ComparisonChartsView
      pockets={list}
      colorById={colorById}
      startDate={startDate}
      endDate="2024-02-01"
      benchmarks={benchmarks}
    />
  );

describe('ComparisonChartsView', () => {
  beforeEach(() => {
    mocks.lines.length = 0;
    mocks.useManyPocketVectors.mockImplementation((requests: unknown[]) =>
      requests.map(() => ({ data: vectors, isLoading: false, error: null }))
    );
  });

  it('requests one query per portfolio, benchmarks with the first one only', () => {
    renderView(pockets, ['sp500']);
    const requests = mocks.useManyPocketVectors.mock.calls.at(-1)?.[0] as Record<string, unknown>[];
    expect(requests).toHaveLength(3);
    expect(requests.map((r) => r.pocketName)).toEqual(['A', 'B', 'C']);
    expect(requests[0]?.benchmarks).toBe('["sp500"]');
    expect(requests[0]?.vectors).toEqual([
      'pocket_value_vector',
      'profit_vector',
      'twr_index_vector',
      'benchmarks',
    ]);
    expect(requests[1]?.benchmarks).toBeUndefined();
    expect(requests[1]?.vectors).toEqual([
      'pocket_value_vector',
      'profit_vector',
      'twr_index_vector',
    ]);
  });

  it('does not ask for benchmarks when none is selected', () => {
    renderView(pockets, []);
    const requests = mocks.useManyPocketVectors.mock.calls.at(-1)?.[0] as Record<string, unknown>[];
    expect(requests.every((r) => r.benchmarks === undefined)).toBe(true);
    expect(requests.every((r) => !(r.vectors as string[]).includes('benchmarks'))).toBe(true);
  });

  it('renders the three comparison cards with a line per portfolio', () => {
    renderView();
    expect(screen.getAllByTestId('card').map((el) => el.textContent)).toEqual([
      'Zwrot względny (%)',
      'Wartość portfeli',
      'Profit / Loss',
    ]);
    expect(lineProps('Wartość portfeli')?.dataKeys).toEqual(['pocket-1', 'pocket-2', 'pocket-3']);
    expect(lineProps('Wartość portfeli')?.colors).toEqual(['#111111', '#222222', '#333333']);
  });

  it('draws benchmark lines dashed in grey', () => {
    mocks.useManyPocketVectors.mockImplementation((requests: unknown[]) =>
      requests.map((_, i) => ({
        data: i === 0 ? { ...vectors, benchmarks: { sp500: [1, 1.05] } } : vectors,
        isLoading: false,
        error: null,
      }))
    );
    renderView(pockets, ['sp500']);
    const card = lineProps('Zwrot względny (%)');
    expect(card?.dashedKeys).toEqual(['benchmark-sp500']);
    expect(card?.labels).toMatchObject({ 'benchmark-sp500': 'S&P500' });
    expect((card?.colors as string[]).at(-1)).toBe('#616161');
  });

  it('has no dashed lines without benchmarks', () => {
    renderView();
    expect(lineProps('Zwrot względny (%)')?.dashedKeys).toEqual([]);
  });

  it('labels the currency in the legend when currencies are mixed', () => {
    renderView([
      pocket({ id: 1, name: 'A' }),
      pocket({ id: 2, name: 'B', base_currency: currency({ id: 2, code: 'USD' }) }),
    ]);
    const card = lineProps('Wartość portfeli');
    expect(card?.labels).toMatchObject({ 'pocket-1': 'A (PLN)', 'pocket-2': 'B (USD)' });
    expect(card?.currency).toBeUndefined();
  });

  it('is loading while the start date is still unknown', () => {
    renderView(pockets, [], '');
    expect(lineProps('Wartość portfeli')?.loading).toBe(true);
  });
});

import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import PocketChartsView from './PocketChartsView';
import { httpError } from '../../test/axios';
import { pocket } from '../../test/factories';

const mocks = vi.hoisted(() => ({
  usePocketVectors: vi.fn(),
  usePositions: vi.fn(),
  useCurrencySplit: vi.fn(),
  lines: [] as Record<string, unknown>[],
}));

vi.mock('../../hooks/usePocketVectors', () => ({ usePocketVectors: mocks.usePocketVectors }));
vi.mock('../../hooks/usePositions', () => ({ usePositions: mocks.usePositions }));
vi.mock('../../hooks/useCurrencySplit', () => ({ useCurrencySplit: mocks.useCurrencySplit }));
vi.mock('./LineChartCard', () => ({
  default: (props: Record<string, unknown>) => {
    mocks.lines.push(props);
    return <div data-testid="card">{String(props.title)}</div>;
  },
}));
vi.mock('./AreaChartCard', () => ({
  default: (props: { title: string }) => <div data-testid="card">{props.title}</div>,
}));
vi.mock('./PieChartCard', () => ({
  default: (props: { title: string }) => <div data-testid="card">{props.title}</div>,
}));

const vectors = {
  date: ['2024-01-01', '2024-01-02'],
  assets: { AAPL: [1, 2] },
  asset_classes: { Stock: [1, 2] },
  net_deposits_vector: [1, 1],
  transaction_cost_vector: [0, 0],
  profit_vector: [0, 1],
  free_cash_vector: [0, 0],
  pocket_value_vector: [1, 2],
  twr_index_vector: [1, 1.1],
};

const lineProps = (title: string) => mocks.lines.filter((p) => p.title === title).at(-1);
const titles = () => screen.getAllByTestId('card').map((el) => el.textContent);

const renderView = (benchmarks: string[] = [], startDate = '2024-01-01') =>
  render(
    <PocketChartsView
      pocket={pocket({ name: 'IKE' })}
      startDate={startDate}
      endDate="2024-02-01"
      benchmarks={benchmarks}
    />
  );

describe('PocketChartsView', () => {
  beforeEach(() => {
    mocks.lines.length = 0;
    mocks.usePocketVectors.mockReturnValue({ data: vectors, isLoading: false, error: null });
    mocks.usePositions.mockReturnValue({ data: [], isLoading: false, error: null });
    mocks.useCurrencySplit.mockReturnValue({ data: undefined, isLoading: false, error: null });
  });

  it('renders the portfolio cards in the portfolio currency', () => {
    renderView();
    expect(titles()).toEqual(
      expect.arrayContaining([
        'Alokacja aktywów',
        'Aktywa — stos',
        'Klasy aktywów — stos',
        'Podział na waluty',
        'Wartość portfela',
      ])
    );
    expect(titles()).not.toContain('Dywidendy skumulowane');
    expect(lineProps('Wartość portfela')?.currency).toBe('PLN');
  });

  it('shows cumulative dividends only when the vector exists', () => {
    mocks.usePocketVectors.mockReturnValue({
      data: { ...vectors, dividend_income_vector: [0, 5] },
      isLoading: false,
      error: null,
    });
    renderView();
    expect(titles()).toContain('Dywidendy skumulowane');
  });

  it('passes the benchmarks to the vectors hook as JSON, or nothing', () => {
    const { unmount } = renderView(['sp500']);
    expect(mocks.usePocketVectors).toHaveBeenLastCalledWith(
      'IKE',
      '2024-01-01',
      '2024-02-01',
      undefined,
      '["sp500"]'
    );
    unmount();
    renderView([]);
    expect(mocks.usePocketVectors).toHaveBeenLastCalledWith(
      'IKE',
      '2024-01-01',
      '2024-02-01',
      undefined,
      undefined
    );
  });

  it('draws benchmark lines dashed on the return card', () => {
    mocks.usePocketVectors.mockReturnValue({
      data: { ...vectors, benchmarks: { sp500: [1, 1.05] } },
      isLoading: false,
      error: null,
    });
    renderView(['sp500']);
    const card = lineProps('Zwrot (%)');
    expect(card?.dashedKeys).toEqual(['benchmark-sp500']);
    expect(card?.labels).toMatchObject({ 'benchmark-sp500': 'S&P500' });
    expect(card?.dataKeys).toEqual(['return_percent', 'benchmark-sp500']);
  });

  it('has no dashed lines without benchmarks', () => {
    renderView();
    expect(lineProps('Zwrot (%)')?.dashedKeys).toEqual([]);
  });

  it('names an unknown portfolio when the vectors answer 404 PORTFOLIO_NOT_FOUND', () => {
    mocks.usePocketVectors.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: httpError(404, { detail: 'Portfolio not found', code: 'PORTFOLIO_NOT_FOUND' }),
    });
    renderView();
    expect(screen.getByRole('alert')).toHaveTextContent('Nie znaleziono portfela');
    expect(lineProps('Wartość portfela')?.error).toMatch(/Nie znaleziono portfela/);
  });

  it('is loading while the start date is still unknown', () => {
    mocks.usePocketVectors.mockReturnValue({ data: undefined, isLoading: false, error: null });
    renderView([], '');
    expect(lineProps('Wartość portfela')?.loading).toBe(true);
  });
});

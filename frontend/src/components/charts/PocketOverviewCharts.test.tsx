import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import PocketOverviewCharts from './PocketOverviewCharts';
import { httpError } from '../../test/axios';
import { asset, pocket, position } from '../../test/factories';

const mocks = vi.hoisted(() => ({
  usePocketVectors: vi.fn(),
  usePositions: vi.fn(),
  useChartRange: vi.fn(),
  lines: [] as Record<string, unknown>[],
  pies: [] as Record<string, unknown>[],
}));

vi.mock('../../hooks/usePocketVectors', () => ({ usePocketVectors: mocks.usePocketVectors }));
vi.mock('../../hooks/usePositions', () => ({ usePositions: mocks.usePositions }));
vi.mock('../../hooks/useChartRange', () => ({ useChartRange: mocks.useChartRange }));
vi.mock('./LineChartCard', () => ({
  default: (props: Record<string, unknown>) => {
    mocks.lines.push(props);
    return <div data-testid="line">{String(props.title)}</div>;
  },
}));
vi.mock('./PieChartCard', () => ({
  default: (props: Record<string, unknown>) => {
    mocks.pies.push(props);
    return <div data-testid="pie">{String(props.title)}</div>;
  },
}));

const vectors = {
  date: ['2024-01-01', '2024-01-02'],
  assets: {},
  asset_classes: {},
  net_deposits_vector: [100, 100],
  profit_vector: [0, 5],
  pocket_value_vector: [100, 105],
  twr_index_vector: [1, 1.05],
  drawdown_vector: [0, 0],
};

const holdings = [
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

const lastLine = (title: string) => mocks.lines.filter((p) => p.title === title).at(-1);
const lastPie = () => mocks.pies.at(-1);

const renderCharts = (cash = 50) =>
  render(<PocketOverviewCharts pocket={pocket({ id: 7, name: 'IKE', cash_balance: cash })} />);

describe('PocketOverviewCharts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.lines.length = 0;
    mocks.pies.length = 0;
    mocks.useChartRange.mockReturnValue({
      startDate: '2024-01-01',
      endDate: '2024-02-01',
      setRange: vi.fn(),
    });
    mocks.usePocketVectors.mockReturnValue({ data: vectors, isLoading: false, error: null });
    mocks.usePositions.mockReturnValue({ data: holdings, isLoading: false, error: null });
  });

  it('shows the four cards under a Wykresy heading', () => {
    renderCharts();
    expect(screen.getByRole('heading', { name: 'Wykresy' })).toBeInTheDocument();
    expect(screen.getAllByTestId('pie').map((el) => el.textContent)).toEqual([
      'Struktura inwestycji',
    ]);
    expect(screen.getAllByTestId('line').map((el) => el.textContent)).toEqual([
      'Zysk / Strata',
      'Wartość portfela vs Wpłaty netto',
      'Drawdown (%)',
    ]);
  });

  it('asks for the named vectors the cards read, over the range of this portfolio', () => {
    renderCharts();
    expect(mocks.useChartRange).toHaveBeenCalledWith([7]);
    expect(mocks.usePocketVectors).toHaveBeenLastCalledWith('IKE', '2024-01-01', '2024-02-01', [
      'pocket_value_vector',
      'net_deposits_vector',
      'profit_vector',
      'twr_index_vector',
      'drawdown_vector',
    ]);
    expect(mocks.usePositions).toHaveBeenCalledWith('IKE');
  });

  it('feeds the line cards with the vectors, in the portfolio currency', () => {
    renderCharts();
    expect(lastLine('Zysk / Strata')?.currency).toBe('PLN');
    expect(lastLine('Zysk / Strata')?.data).toEqual([
      expect.objectContaining({ date: '2024-01-01', profit: 0 }),
      expect.objectContaining({ date: '2024-01-02', profit: 5 }),
    ]);
    expect(lastLine('Wartość portfela vs Wpłaty netto')?.data).toEqual([
      { date: '2024-01-01', 'Wartość portfela': 100, 'Wpłaty netto': 100 },
      { date: '2024-01-02', 'Wartość portfela': 105, 'Wpłaty netto': 100 },
    ]);
    expect(lastLine('Drawdown (%)')?.data).toEqual([
      expect.objectContaining({ drawdown: 0 }),
      expect.objectContaining({ drawdown: 0 }),
    ]);
  });

  it('splits the structure by ticker with the cash balance as its own slice', () => {
    renderCharts(50);
    expect(lastPie()?.data).toEqual([
      { name: 'AAPL', value: 600 },
      { name: 'MSFT', value: 300 },
      { name: 'VWCE', value: 100 },
      { name: 'Gotówka', value: 50 },
    ]);
    expect(lastPie()?.currency).toBe('PLN');
    expect(screen.getByRole('button', { name: 'Walor' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('switches the structure to asset classes and back', async () => {
    renderCharts(50);
    await userEvent.click(screen.getByRole('button', { name: 'Klasa aktywów' }));
    expect(lastPie()?.data).toEqual([
      { name: 'Stock', value: 900 },
      { name: 'ETF', value: 100 },
      { name: 'Gotówka', value: 50 },
    ]);
    expect(screen.getByRole('button', { name: 'Klasa aktywów' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    await userEvent.click(screen.getByRole('button', { name: 'Walor' }));
    expect(lastPie()?.data).toEqual(expect.arrayContaining([{ name: 'AAPL', value: 600 }]));
  });

  it('keeps the chosen split when pressing the active button again', async () => {
    renderCharts();
    await userEvent.click(screen.getByRole('button', { name: 'Klasa aktywów' }));
    await userEvent.click(screen.getByRole('button', { name: 'Klasa aktywów' }));
    expect(screen.getByRole('button', { name: 'Klasa aktywów' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(lastPie()?.data).toContainEqual({ name: 'Stock', value: 900 });
  });

  it('says "Brak pozycji" when there is nothing to split', () => {
    mocks.usePositions.mockReturnValue({ data: [], isLoading: false, error: null });
    renderCharts(0);
    expect(lastPie()?.error).toBe('Brak pozycji');
    expect(lastPie()?.data).toEqual([]);
  });

  it('shows the cash alone when only cash is left', () => {
    mocks.usePositions.mockReturnValue({ data: [], isLoading: false, error: null });
    renderCharts(80);
    expect(lastPie()?.error).toBeNull();
    expect(lastPie()?.data).toEqual([{ name: 'Gotówka', value: 80 }]);
  });

  it('says that the portfolio is unknown when the vectors answer 404 PORTFOLIO_NOT_FOUND', () => {
    mocks.usePocketVectors.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: httpError(404, { detail: 'Portfolio not found', code: 'PORTFOLIO_NOT_FOUND' }),
    });
    renderCharts();
    expect(within(screen.getByRole('alert')).getByText(/Nie znaleziono portfela/)).toBeVisible();
    expect(lastLine('Zysk / Strata')?.error).toBe('Nie znaleziono portfela');
    expect(lastLine('Drawdown (%)')?.error).toBe('Nie znaleziono portfela');
  });

  it('shows the generic server message for a 500', () => {
    mocks.usePocketVectors.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: httpError(500, { detail: 'boom' }),
    });
    renderCharts();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Błąd serwera — spróbuj ponownie za chwilę');
    expect(alert).not.toHaveTextContent('Nie znaleziono portfela');
    expect(lastLine('Zysk / Strata')?.error).toBe('Błąd serwera — spróbuj ponownie za chwilę');
  });

  it('shows no alert when everything loads', () => {
    renderCharts();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(lastLine('Zysk / Strata')?.error).toBeNull();
  });

  it('is loading while the start date is still unknown', () => {
    mocks.useChartRange.mockReturnValue({
      startDate: '',
      endDate: '2024-02-01',
      setRange: vi.fn(),
    });
    mocks.usePocketVectors.mockReturnValue({ data: undefined, isLoading: false, error: null });
    renderCharts();
    expect(lastLine('Zysk / Strata')?.loading).toBe(true);
    expect(lastLine('Wartość portfela vs Wpłaty netto')?.loading).toBe(true);
    expect(lastLine('Drawdown (%)')?.loading).toBe(true);
  });

  it('shows the structure as loading until the positions arrive, and a failure of them', () => {
    mocks.usePositions.mockReturnValue({ data: undefined, isLoading: true, error: null });
    const { unmount } = renderCharts();
    expect(lastPie()?.loading).toBe(true);
    unmount();

    mocks.usePositions.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: httpError(500),
    });
    renderCharts();
    expect(lastPie()?.error).toBe('Błąd podczas ładowania pozycji');
  });
});

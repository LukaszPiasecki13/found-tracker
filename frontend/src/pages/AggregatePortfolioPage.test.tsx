import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import AggregatePortfolioPage from './AggregatePortfolioPage';
import { httpError } from '../test/axios';
import { accountPositions, pocket } from '../test/factories';
import { renderWithProviders } from '../test/render';

const mocks = vi.hoisted(() => ({
  useAccountPositions: vi.fn(),
  useAccountVectors: vi.fn(),
  usePockets: vi.fn(),
  useChartRange: vi.fn(),
}));

vi.mock('../hooks/useAccountPositions', () => ({ useAccountPositions: mocks.useAccountPositions }));
vi.mock('../hooks/useAccountVectors', () => ({ useAccountVectors: mocks.useAccountVectors }));
vi.mock('../hooks/usePockets', () => ({ usePockets: mocks.usePockets }));
vi.mock('../hooks/useChartRange', () => ({ useChartRange: mocks.useChartRange }));
vi.mock('../components/AggregatePositionsTable', () => ({
  default: (props: { positions: { asset_id: number }[]; currencyCode: string }) => (
    <div data-testid="positions-table">
      {props.positions.length} pozycje w {props.currencyCode}
    </div>
  ),
}));
vi.mock('../components/charts/AggregateOverviewCharts', () => ({
  default: (props: { vectorsLoading: boolean }) => (
    <section data-testid="overview-charts">
      wykresy {props.vectorsLoading ? 'ładują się' : 'gotowe'}
    </section>
  ),
}));

const VECTORS = {
  date: ['2024-01-01', '2024-01-02', '2024-01-03'],
  assets: {},
  asset_classes: {},
  net_deposits_vector: [],
  transaction_cost_vector: [],
  profit_vector: [],
  free_cash_vector: [],
  pocket_value_vector: [],
  twr_index_vector: [1, 1.05, 1.1],
  xirr_vector: [null, 8, 12.5],
};

const renderPage = () => renderWithProviders(<AggregatePortfolioPage />, { route: '/portfolio' });
const text = () => document.body.textContent?.replace(/\s/g, ' ') ?? '';

const ready = () => {
  mocks.useAccountPositions.mockReturnValue({
    data: accountPositions(),
    isLoading: false,
    error: null,
  });
  mocks.usePockets.mockReturnValue({
    data: [pocket({ id: 1 }), pocket({ id: 2, name: 'XTB' })],
    isLoading: false,
  });
  mocks.useChartRange.mockReturnValue({ startDate: '2024-01-01', endDate: '2024-06-30' });
  mocks.useAccountVectors.mockReturnValue({ data: VECTORS, isLoading: false, error: null });
};

describe('AggregatePortfolioPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ready();
  });

  it('shows the four cards, the merged table and the charts without editing actions', () => {
    renderPage();

    expect(screen.getByRole('heading', { level: 1, name: 'Wszystkie portfele' })).toBeVisible();
    expect(screen.getByText('Wartość całkowita')).toBeInTheDocument();
    expect(screen.getByText('Wartość pozycji')).toBeInTheDocument();
    expect(screen.getByText('Saldo gotówkowe')).toBeInTheDocument();
    expect(screen.getByText('Zysk/Strata')).toBeInTheDocument();
    expect(text()).toContain('10 000,00 zł');
    expect(screen.getByTestId('positions-table')).toHaveTextContent('1 pozycje w PLN');
    expect(screen.getByTestId('overview-charts')).toHaveTextContent('gotowe');
    for (const action of ['Kup aktywo', 'Sprzedaj', 'Gotówka', 'Import', 'Edytuj']) {
      expect(screen.queryByRole('button', { name: action })).not.toBeInTheDocument();
    }
  });

  it('reads TWR and XIRR from the last point of the account vectors', () => {
    renderPage();

    expect(text()).toContain('Zwrot (TWR): 10,00%');
    expect(text()).toContain('XIRR: 12,50%');
  });

  it('asks for the vectors of all portfolios, from their earliest operation', () => {
    renderPage();

    expect(mocks.useChartRange).toHaveBeenCalledWith([1, 2]);
    expect(mocks.useAccountVectors).toHaveBeenCalledWith(
      '2024-01-01',
      '2024-06-30',
      expect.arrayContaining(['twr_index_vector', 'xirr_vector'])
    );
  });

  it('does not ask for the vectors until the portfolios are loaded', () => {
    mocks.usePockets.mockReturnValue({ data: undefined, isLoading: true });
    mocks.useChartRange.mockReturnValue({ startDate: '1990-01-01', endDate: '2024-06-30' });
    mocks.useAccountVectors.mockReturnValue({ data: undefined, isLoading: false, error: null });
    renderPage();

    expect(mocks.useAccountVectors).toHaveBeenCalledWith('', '', expect.any(Array));
    expect(screen.getByTestId('overview-charts')).toHaveTextContent('ładują się');
  });

  it('does not ask while the first operation is still unknown', () => {
    mocks.useChartRange.mockReturnValue({ startDate: '', endDate: '2024-06-30' });
    renderPage();

    expect(mocks.useAccountVectors).toHaveBeenCalledWith('', '', expect.any(Array));
  });

  it('explains that the profit differs from the chart by the rate used', () => {
    renderPage();

    expect(
      screen.getAllByLabelText(/bieżącym kursem walut; wykresy używają kursu z dnia/).length
    ).toBeGreaterThan(0);
  });

  it('shows the message for a missing rate instead of cards and table', () => {
    mocks.useAccountPositions.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: httpError(404, { code: 'RATE_MISSING', detail: 'Rate missing' }),
    });
    renderPage();

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Brak kursu waluty jednego z portfeli — nie można policzyć widoku zbiorczego'
    );
    expect(screen.queryByTestId('positions-table')).not.toBeInTheDocument();
    expect(screen.queryByText('Wartość całkowita')).not.toBeInTheDocument();
  });

  it('shows a generic message for another failure', () => {
    mocks.useAccountPositions.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: httpError(500),
    });
    renderPage();

    expect(screen.getByRole('alert')).toHaveTextContent('Błąd serwera');
  });

  it('shows a spinner while the account loads', () => {
    mocks.useAccountPositions.mockReturnValue({ data: undefined, isLoading: true, error: null });
    renderPage();

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('says so for an account without portfolios', () => {
    mocks.usePockets.mockReturnValue({ data: [], isLoading: false });
    mocks.useAccountPositions.mockReturnValue({
      data: accountPositions({ positions: [], total_value: 0 }),
      isLoading: false,
      error: null,
    });
    renderPage();

    expect(screen.getByText('Na koncie nie ma jeszcze portfeli ani operacji.')).toBeVisible();
  });
});

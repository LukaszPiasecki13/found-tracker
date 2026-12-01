import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import PocketDetailsPage from './PocketDetailsPage';
import { httpError } from '../test/axios';
import { asset, pocket, position } from '../test/factories';
import { renderWithProviders } from '../test/render';

const mocks = vi.hoisted(() => ({ usePocketByName: vi.fn(), usePositions: vi.fn() }));

vi.mock('../hooks/usePockets', () => ({ usePocketByName: mocks.usePocketByName }));
vi.mock('../hooks/usePositions', () => ({ usePositions: mocks.usePositions }));
vi.mock('../components/PositionsTable', () => ({
  default: (props: { positions: { id: number }[] }) => (
    <div data-testid="positions-table">{props.positions.length} pozycje</div>
  ),
}));
vi.mock('../components/charts/PocketOverviewCharts', () => ({
  default: (props: { pocket: { name: string } }) => (
    <section data-testid="overview-charts">wykresy {props.pocket.name}</section>
  ),
}));
// The dialogs fetch their own data and are closed here.
vi.mock('../components/dialogs/BuyAssetDialog', () => ({ default: () => null }));
vi.mock('../components/dialogs/SellAssetDialog', () => ({ default: () => null }));
vi.mock('../components/dialogs/CashOperationDialog', () => ({ default: () => null }));
vi.mock('../components/dialogs/ImportDialog', () => ({ default: () => null }));
vi.mock('../components/dialogs/EditPocketDialog', () => ({ default: () => null }));

const renderPage = () =>
  renderWithProviders(<PocketDetailsPage />, { route: '/pockets/IKE', path: '/pockets/:slug' });

const ready = () => {
  mocks.usePocketByName.mockReturnValue({
    data: pocket({ name: 'IKE', cash_balance: 250 }),
    isLoading: false,
    error: null,
  });
  mocks.usePositions.mockReturnValue({
    data: [position({ market_value: 1000, asset: asset({ ticker: 'AAPL' }) })],
    isLoading: false,
    error: null,
  });
};

describe('PocketDetailsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ready();
  });

  it('shows the positions table with the four charts section below it', () => {
    renderPage();
    expect(screen.getByRole('heading', { level: 1, name: 'IKE' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pozycje' })).toBeInTheDocument();
    const table = screen.getByTestId('positions-table');
    const charts = screen.getByTestId('overview-charts');
    expect(table).toHaveTextContent('1 pozycje');
    expect(charts).toHaveTextContent('wykresy IKE');
    expect(table.compareDocumentPosition(charts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps the summary cards', () => {
    renderPage();
    expect(screen.getByText('Saldo gotówkowe')).toBeInTheDocument();
    expect(screen.getByText('Całkowita wartość')).toBeInTheDocument();
  });

  it('shows a spinner while the portfolio loads', () => {
    mocks.usePocketByName.mockReturnValue({ data: undefined, isLoading: true, error: null });
    renderPage();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(screen.queryByTestId('overview-charts')).not.toBeInTheDocument();
  });

  it('shows the not-found page for an unknown portfolio, without charts', () => {
    mocks.usePocketByName.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: httpError(404, { code: 'PORTFOLIO_NOT_FOUND' }),
    });
    renderPage();
    expect(screen.getByRole('heading', { name: /Nie znaleziono portfela „IKE”/ })).toBeVisible();
    expect(screen.queryByTestId('overview-charts')).not.toBeInTheDocument();
    expect(screen.queryByTestId('positions-table')).not.toBeInTheDocument();
  });

  it('shows the not-found page when the portfolio is missing without an error', () => {
    mocks.usePocketByName.mockReturnValue({ data: undefined, isLoading: false, error: null });
    renderPage();
    expect(screen.getByRole('heading', { name: /Nie znaleziono portfela/ })).toBeVisible();
  });
});

import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import AggregateHistoryPage from './AggregateHistoryPage';
import { operation } from '../test/factories';
import { renderWithProviders } from '../test/render';

const mocks = vi.hoisted(() => ({ useOperations: vi.fn(), table: vi.fn() }));

vi.mock('../hooks/useOperations', () => ({ useOperations: mocks.useOperations }));
vi.mock('../components/OperationsTable', () => ({
  default: (props: { operations: unknown[]; showPocket?: boolean; error?: unknown }) => {
    mocks.table(props);
    return <div data-testid="operations-table">{props.operations.length} operacje</div>;
  },
}));

const renderPage = () =>
  renderWithProviders(<AggregateHistoryPage />, { route: '/portfolio/history' });

describe('AggregateHistoryPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useOperations.mockReturnValue({
      data: [operation({ id: 1, portfolio_id: 1 }), operation({ id: 2, portfolio_id: 2 })],
      isLoading: false,
      error: null,
    });
  });

  it('lists the operations of all portfolios with the portfolio column', () => {
    renderPage();

    expect(
      screen.getByRole('heading', { level: 1, name: 'Historia operacji — wszystkie portfele' })
    ).toBeVisible();
    expect(screen.getByTestId('operations-table')).toHaveTextContent('2 operacje');
    expect(mocks.table).toHaveBeenCalledWith(expect.objectContaining({ showPocket: true }));
  });

  it('asks for the operations without a portfolio name', () => {
    renderPage();

    expect(mocks.useOperations).toHaveBeenCalledWith();
  });

  it('passes a failed query on to the table', () => {
    const failure = new Error('down');
    mocks.useOperations.mockReturnValue({ data: undefined, isLoading: false, error: failure });
    renderPage();

    expect(mocks.table).toHaveBeenCalledWith(expect.objectContaining({ error: failure }));
    expect(screen.getByTestId('operations-table')).toHaveTextContent('0 operacje');
  });
});

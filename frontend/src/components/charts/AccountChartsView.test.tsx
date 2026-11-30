import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import AccountChartsView from './AccountChartsView';

const mocks = vi.hoisted(() => ({
  useAccountVectors: vi.fn(),
  useCurrencySplit: vi.fn(),
}));

vi.mock('../../hooks/useAccountVectors', () => ({ useAccountVectors: mocks.useAccountVectors }));
vi.mock('../../hooks/useCurrencySplit', () => ({ useCurrencySplit: mocks.useCurrencySplit }));
vi.mock('./LineChartCard', () => ({
  default: (props: { title: string }) => <div data-testid="card">{props.title}</div>,
}));
vi.mock('./AreaChartCard', () => ({
  default: (props: { title: string }) => <div data-testid="card">{props.title}</div>,
}));
vi.mock('./PieChartCard', () => ({
  default: (props: { title: string }) => <div data-testid="card">{props.title}</div>,
}));

const split = { data: undefined, isLoading: false, error: null };

describe('AccountChartsView', () => {
  beforeEach(() => {
    mocks.useCurrencySplit.mockReturnValue(split);
  });

  it('says so when the account has no operations', () => {
    mocks.useAccountVectors.mockReturnValue({ data: {}, isLoading: false, error: null });
    render(<AccountChartsView startDate="2023-10-01" endDate="2024-01-01" />);
    expect(screen.getByText('Na koncie nie ma jeszcze operacji.')).toBeInTheDocument();
  });

  it('shows no alert when there is data, and renders the nine account cards', () => {
    mocks.useAccountVectors.mockReturnValue({
      data: {
        date: ['2024-01-01'],
        pocket_value_vector: [1],
        net_deposits_vector: [1],
        profit_vector: [0],
        transaction_cost_vector: [0],
        free_cash_vector: [0],
        assets: {},
        asset_classes: {},
      },
      isLoading: false,
      error: null,
    });
    render(<AccountChartsView startDate="2023-10-01" endDate="2024-01-01" />);
    expect(screen.queryByText('Na koncie nie ma jeszcze operacji.')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('card')).toHaveLength(9);
  });

  it('warns instead of alerting when the query fails', () => {
    mocks.useAccountVectors.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error('boom'),
    });
    render(<AccountChartsView startDate="2023-10-01" endDate="2024-01-01" />);
    expect(screen.getByText(/Błąd podczas ładowania danych analitycznych/)).toBeInTheDocument();
    expect(screen.queryByText('Na koncie nie ma jeszcze operacji.')).not.toBeInTheDocument();
  });
});

import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import dayjs from 'dayjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import PortfolioChartsTab from './PortfolioChartsTab';
import { INVESTMENT_START } from '../../lib/constants';
import { currency, operation, pocket } from '../../test/factories';
import { renderWithProviders } from '../../test/render';

const mocks = vi.hoisted(() => ({
  useOperations: vi.fn(),
  account: vi.fn(),
  pocket: vi.fn(),
}));

vi.mock('../../hooks/useOperations', () => ({ useOperations: mocks.useOperations }));
vi.mock('./AccountChartsView', () => ({
  default: (props: unknown) => {
    mocks.account(props);
    return <div data-testid="account-view" />;
  },
}));
vi.mock('./PocketChartsView', () => ({
  default: (props: { pocket: { name: string } }) => {
    mocks.pocket(props);
    return <div data-testid="pocket-view">{props.pocket.name}</div>;
  },
}));

const pockets = [
  pocket({ id: 1, name: 'One', base_currency: currency({ code: 'PLN' }) }),
  pocket({ id: 2, name: 'Two', base_currency: currency({ code: 'USD' }) }),
];

const operations = [
  operation({ id: 1, portfolio_id: 1, operation_date: '2024-03-05' }),
  operation({ id: 2, portfolio_id: 2, operation_date: '2023-12-01' }),
];

const lastCall = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1)?.[0];

const choose = async (name: string) => {
  await userEvent.click(screen.getByRole('combobox', { name: 'Widok' }));
  await userEvent.click(screen.getByRole('option', { name }));
};

describe('PortfolioChartsTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useOperations.mockReturnValue({ data: operations, isLoading: false });
  });

  it('shows the account without a benchmark selector', () => {
    renderWithProviders(<PortfolioChartsTab pockets={pockets} />);
    expect(screen.getByTestId('account-view')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Widok' })).toHaveTextContent('Całe konto');
    expect(screen.queryByText(/Wybierz benchmarki/)).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('shows the account for a user without portfolios and no view selector', () => {
    renderWithProviders(<PortfolioChartsTab pockets={[]} />);
    expect(screen.getByTestId('account-view')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Widok' })).not.toBeInTheDocument();
  });

  it('lists the account and each portfolio with its currency', async () => {
    renderWithProviders(<PortfolioChartsTab pockets={pockets} />);
    await userEvent.click(screen.getByRole('combobox', { name: 'Widok' }));
    const options = within(screen.getByRole('listbox')).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Całe konto', 'One (PLN)', 'Two (USD)']);
  });

  it('shows the chosen portfolio and goes back to the account', async () => {
    renderWithProviders(<PortfolioChartsTab pockets={pockets} />);
    await choose('One (PLN)');
    expect(screen.getByTestId('pocket-view')).toHaveTextContent('One');
    expect(screen.queryByTestId('account-view')).not.toBeInTheDocument();
    await choose('Całe konto');
    expect(screen.getByTestId('account-view')).toBeInTheDocument();
  });

  it('offers benchmarks for a portfolio, up to three, and passes them on', async () => {
    renderWithProviders(<PortfolioChartsTab pockets={pockets} />);
    await choose('One (PLN)');
    await userEvent.click(screen.getByRole('checkbox', { name: 'S&P500' }));
    expect(lastCall(mocks.pocket)).toMatchObject({ benchmarks: ['sp500'] });
    await userEvent.click(screen.getByRole('checkbox', { name: 'Nasdaq-100' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'WIG20' }));
    expect(lastCall(mocks.pocket)).toMatchObject({ benchmarks: ['sp500', 'nasdaq', 'wig20'] });
  });

  it('starts the range at the first operation of the view until the user sets one', async () => {
    renderWithProviders(<PortfolioChartsTab pockets={pockets} />);
    expect(lastCall(mocks.account)).toMatchObject({ startDate: INVESTMENT_START });
    await choose('One (PLN)');
    expect(lastCall(mocks.pocket)).toMatchObject({
      startDate: dayjs('2024-03-05').format('YYYY-MM-DD'),
    });
    await choose('Two (USD)');
    expect(lastCall(mocks.pocket)).toMatchObject({
      startDate: dayjs('2023-12-01').format('YYYY-MM-DD'),
    });
    await choose('Całe konto');
    expect(lastCall(mocks.account)).toMatchObject({ startDate: INVESTMENT_START });
  });

  it('keeps a start date the user typed when the view changes', async () => {
    renderWithProviders(<PortfolioChartsTab pockets={pockets} />);
    await choose('One (PLN)');
    fireEvent.change(screen.getByLabelText('Od'), { target: { value: '2024-06-01' } });
    await choose('Two (USD)');
    expect(lastCall(mocks.pocket)).toMatchObject({ startDate: '2024-06-01' });
  });

  it('keeps following the default start after only the end date changed', async () => {
    renderWithProviders(<PortfolioChartsTab pockets={pockets} />);
    await choose('One (PLN)');
    fireEvent.change(screen.getByLabelText('Do'), {
      target: { value: dayjs().format('YYYY-MM-DD') },
    });
    await choose('Two (USD)');
    expect(lastCall(mocks.pocket)).toMatchObject({
      startDate: dayjs('2023-12-01').format('YYYY-MM-DD'),
    });
  });
});

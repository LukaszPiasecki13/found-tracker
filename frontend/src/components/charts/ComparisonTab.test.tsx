import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import dayjs from 'dayjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ComparisonTab from './ComparisonTab';
import { operation, pocket } from '../../test/factories';
import { renderWithProviders } from '../../test/render';

const mocks = vi.hoisted(() => ({ useOperations: vi.fn(), comparison: vi.fn() }));

vi.mock('../../hooks/useOperations', () => ({ useOperations: mocks.useOperations }));
vi.mock('./ComparisonChartsView', () => ({
  default: (props: { pockets: { name: string }[] }) => {
    mocks.comparison(props);
    return <div data-testid="comparison-view">{props.pockets.map((p) => p.name).join(',')}</div>;
  },
}));

const pockets = [
  pocket({ id: 1, name: 'One' }),
  pocket({ id: 2, name: 'Two' }),
  pocket({ id: 3, name: 'Three' }),
  pocket({ id: 4, name: 'Four' }),
  pocket({ id: 5, name: 'Five' }),
];

const operations = [
  operation({ id: 1, portfolio_id: 1, operation_date: '2024-03-05' }),
  operation({ id: 2, portfolio_id: 2, operation_date: '2023-12-01' }),
];

const lastCall = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1)?.[0];
const check = (name: string) => userEvent.click(screen.getByRole('checkbox', { name }));

describe('ComparisonTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useOperations.mockReturnValue({ data: operations, isLoading: false });
  });

  it('asks for a portfolio and draws nothing before one is ticked', async () => {
    renderWithProviders(<ComparisonTab pockets={pockets} />);
    expect(screen.getByText('Wybierz co najmniej jeden portfel.')).toBeInTheDocument();
    expect(screen.queryByTestId('comparison-view')).not.toBeInTheDocument();
    await check('One');
    expect(screen.queryByText('Wybierz co najmniej jeden portfel.')).not.toBeInTheDocument();
    expect(screen.getByTestId('comparison-view')).toHaveTextContent('One');
  });

  it('compares up to four portfolios in list order', async () => {
    renderWithProviders(<ComparisonTab pockets={pockets} />);
    await check('Two');
    await check('One');
    expect(screen.getByTestId('comparison-view')).toHaveTextContent('One,Two');
    await check('Three');
    await check('Four');
    expect(screen.getByTestId('comparison-view')).toHaveTextContent('One,Two,Three,Four');
    await check('Four');
    await check('Three');
    await check('Two');
    await check('One');
    expect(screen.queryByTestId('comparison-view')).not.toBeInTheDocument();
  });

  it('disables the fifth portfolio until one is cleared', async () => {
    renderWithProviders(<ComparisonTab pockets={pockets} />);
    for (const name of ['One', 'Two', 'Three', 'Four']) await check(name);
    expect(screen.getByRole('checkbox', { name: 'Five' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'One' })).toBeEnabled();
    await check('One');
    expect(screen.getByRole('checkbox', { name: 'Five' })).toBeEnabled();
  });

  it('passes the benchmarks to the comparison', async () => {
    renderWithProviders(<ComparisonTab pockets={pockets} />);
    await check('One');
    await check('Two');
    await userEvent.click(screen.getByRole('checkbox', { name: 'S&P500' }));
    expect(lastCall(mocks.comparison)).toMatchObject({ benchmarks: ['sp500'] });
  });

  it('starts at the earliest operation of the selection until the user sets a start', async () => {
    renderWithProviders(<ComparisonTab pockets={pockets} />);
    await check('One');
    await check('Two');
    expect(lastCall(mocks.comparison)).toMatchObject({
      startDate: dayjs('2023-12-01').format('YYYY-MM-DD'),
    });
    fireEvent.change(screen.getByLabelText('Od'), { target: { value: '2024-06-01' } });
    await check('Three');
    expect(lastCall(mocks.comparison)).toMatchObject({ startDate: '2024-06-01' });
  });
});

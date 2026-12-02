import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import PortfolioSwitcher from './PortfolioSwitcher';
import { useAuth } from '../../contexts/AuthContext';
import { loadLastView } from '../../lib/portfolioView';
import { httpError } from '../../test/axios';
import { accountPositions, currency, pocket, userProfile } from '../../test/factories';
import { renderWithProviders } from '../../test/render';
import { useLocation } from 'react-router-dom';

const mocks = vi.hoisted(() => ({ usePockets: vi.fn(), useAccountPositions: vi.fn() }));

vi.mock('../../hooks/usePockets', () => ({ usePockets: mocks.usePockets }));
vi.mock('../../hooks/useAccountPositions', () => ({
  useAccountPositions: mocks.useAccountPositions,
}));
vi.mock('../../contexts/AuthContext');
vi.mock('../dialogs/AddPocketDialog', () => ({
  default: ({ open }: { open: boolean }) => (open ? <div role="dialog">Nowy portfel</div> : null),
}));

const Where = () => <output aria-label="adres">{useLocation().pathname}</output>;

const renderSwitcher = (route = '/') =>
  renderWithProviders(
    <>
      <PortfolioSwitcher />
      <Where />
    </>,
    { route }
  );

const PORTFOLIOS = [
  pocket({ id: 1, name: 'Obligacje', total_value: 12000, base_currency: currency() }),
  pocket({
    id: 2,
    name: 'XTB USD',
    total_value: 3500,
    base_currency: currency({ id: 2, code: 'USD' }),
  }),
];

beforeEach(() => {
  vi.mocked(useAuth).mockReturnValue({ user: userProfile({ id: 1 }) } as ReturnType<
    typeof useAuth
  >);
  mocks.usePockets.mockReturnValue({ data: PORTFOLIOS, isLoading: false, error: null });
  mocks.useAccountPositions.mockReturnValue({
    data: accountPositions({ total_value: 27000 }),
    error: null,
  });
});

afterEach(() => {
  localStorage.clear();
});

const open = async () => {
  await userEvent.click(screen.getByRole('button', { name: /Wybrany widok/ }));
  return screen.getByRole('menu');
};

describe('PortfolioSwitcher', () => {
  it('lists all portfolios first, every portfolio with its value and the add action', async () => {
    renderSwitcher();

    const menu = await open();

    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((item) => item.textContent?.replace(/\s/g, ' '))).toEqual([
      'Wszystkie portfele27 000 zł',
      'Obligacje12 000 zł',
      'XTB USD$3500',
      'Dodaj portfel',
    ]);
  });

  it('shows the current view on the button', () => {
    renderSwitcher('/pockets/Obligacje');

    expect(screen.getByRole('button', { name: 'Wybrany widok: Obligacje' })).toBeInTheDocument();
  });

  it('shows all portfolios as the default view', () => {
    renderSwitcher('/');

    expect(
      screen.getByRole('button', { name: 'Wybrany widok: Wszystkie portfele' })
    ).toBeInTheDocument();
  });

  it('shows a dash instead of a value for a portfolio without a rate, and still navigates', async () => {
    mocks.usePockets.mockReturnValue({
      data: [pocket({ id: 1, name: 'Obligacje', total_value: null, rate_missing: true })],
      isLoading: false,
      error: null,
    });
    renderSwitcher();

    const menu = await open();
    const row = within(menu).getByRole('menuitem', { name: /Obligacje/ });
    expect(row.textContent).toContain('—');

    await userEvent.click(row);
    expect(screen.getByLabelText('adres')).toHaveTextContent('/pockets/Obligacje');
  });

  it('shows a dash for the total when the account view has no rate', async () => {
    mocks.useAccountPositions.mockReturnValue({
      data: undefined,
      error: httpError(404, { code: 'RATE_MISSING' }),
    });
    renderSwitcher();

    const menu = await open();

    expect(
      within(menu).getByRole('menuitem', { name: /Wszystkie portfele/ }).textContent
    ).toContain('—');
  });

  it('navigates to the chosen portfolio and back to all, remembering the choice', async () => {
    renderSwitcher();

    await userEvent.click(within(await open()).getByRole('menuitem', { name: /XTB USD/ }));
    expect(screen.getByLabelText('adres')).toHaveTextContent('/pockets/XTB%20USD');
    expect(loadLastView(1)).toEqual({ kind: 'pocket', name: 'XTB USD' });

    await userEvent.click(
      within(await open()).getByRole('menuitem', { name: /Wszystkie portfele/ })
    );
    expect(screen.getByLabelText('adres')).toHaveTextContent('/portfolio');
    expect(loadLastView(1)).toEqual({ kind: 'aggregate' });
  });

  it('encodes a portfolio name with special characters', async () => {
    mocks.usePockets.mockReturnValue({
      data: [pocket({ id: 1, name: '50% akcje', total_value: 100 })],
      isLoading: false,
      error: null,
    });
    renderSwitcher();

    await userEvent.click(within(await open()).getByRole('menuitem', { name: /50% akcje/ }));

    expect(screen.getByLabelText('adres')).toHaveTextContent('/pockets/50%25%20akcje');
  });

  it('opens the add-portfolio dialog', async () => {
    renderSwitcher();

    await userEvent.click(within(await open()).getByRole('menuitem', { name: /Dodaj portfel/ }));

    expect(screen.getByRole('dialog')).toHaveTextContent('Nowy portfel');
  });

  it('offers the add action when there are no portfolios', async () => {
    mocks.usePockets.mockReturnValue({ data: [], isLoading: false, error: null });
    renderSwitcher();

    const menu = await open();

    expect(within(menu).getAllByRole('menuitem')).toHaveLength(2);
    expect(within(menu).getByRole('menuitem', { name: /Dodaj portfel/ })).toBeInTheDocument();
  });
});

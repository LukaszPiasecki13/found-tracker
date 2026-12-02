import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuth } from '../../contexts/AuthContext';
import { authService } from '../../services/authService';
import { pocketService } from '../../services/pocketService';
import { httpError } from '../../test/axios';
import { currency, userProfile } from '../../test/factories';
import { renderWithProviders } from '../../test/render';
import AccountPanel from './AccountPanel';

vi.mock('../../contexts/AuthContext');
vi.mock('../../services/authService');
vi.mock('../../services/pocketService');

const refreshUserData = vi.fn();

beforeEach(() => {
  refreshUserData.mockResolvedValue(undefined);
  vi.mocked(useAuth).mockReturnValue({
    user: userProfile({ base_currency_id: null }),
    refreshUserData,
  } as unknown as ReturnType<typeof useAuth>);
  vi.mocked(pocketService.getCurrencies).mockResolvedValue([
    currency({ id: 1, code: 'PLN' }),
    currency({ id: 2, code: 'USD' }),
  ]);
});

afterEach(() => {
  vi.resetAllMocks();
});

const choose = async (code: string) => {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('combobox', { name: 'Waluta konta' }));
  await user.click(await screen.findByRole('option', { name: code }));
};

describe('AccountPanel account currency', () => {
  it('shows PLN until the user chooses a currency', async () => {
    renderWithProviders(<AccountPanel />);

    const select = await screen.findByRole('combobox', { name: 'Waluta konta' });
    await waitFor(() => expect(select).toHaveTextContent('PLN'));
  });

  it('saves the chosen currency, reloads the user and the portfolio data', async () => {
    vi.mocked(authService.updateCurrentUser).mockResolvedValue(
      userProfile({ base_currency_id: 2 })
    );
    const { queryClient } = renderWithProviders(<AccountPanel />);
    queryClient.setQueryData(['account-positions'], { cached: true });

    await choose('USD');

    await waitFor(() =>
      expect(authService.updateCurrentUser).toHaveBeenCalledWith({ base_currency_id: 2 })
    );
    await waitFor(() => expect(refreshUserData).toHaveBeenCalled());
    await waitFor(() =>
      expect(queryClient.getQueryState(['account-positions'])?.isInvalidated).toBe(true)
    );
  });

  it('does not save when the shown currency is chosen again', async () => {
    renderWithProviders(<AccountPanel />);

    await choose('PLN');

    expect(authService.updateCurrentUser).not.toHaveBeenCalled();
  });

  it('shows the error and keeps the choice when the save is rejected', async () => {
    vi.mocked(authService.updateCurrentUser).mockRejectedValue(
      httpError(400, { code: 'CURRENCY_NOT_FOUND', detail: 'Currency does not exist' })
    );
    renderWithProviders(<AccountPanel />);

    await choose('USD');

    expect(await screen.findByText('Nie znaleziono waluty')).toBeInTheDocument();
    expect(refreshUserData).not.toHaveBeenCalled();
    const select = screen.getByRole('combobox', { name: 'Waluta konta' });
    expect(within(select).queryByText('USD')).not.toBeInTheDocument();
  });
});

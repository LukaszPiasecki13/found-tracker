import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { DEFAULT_ACCOUNT_CURRENCY } from '../lib/dashboard';
import { invalidatePortfolioData } from '../lib/queryClient';
import { authService } from '../services/authService';
import { useCurrencies } from './usePockets';
import { useNotify } from './useNotify';

/** The code of the currency the whole account is shown in: the user's choice, PLN until
 * they make one (or while the currency list loads). */
export const useAccountCurrency = (): string => {
  const { user } = useAuth();
  const { data: currencies } = useCurrencies();
  const id = user?.base_currency_id;
  if (id == null) return DEFAULT_ACCOUNT_CURRENCY;
  return currencies?.find((currency) => currency.id === id)?.code ?? DEFAULT_ACCOUNT_CURRENCY;
};

/** Saves the account currency; every view derived from it is read again afterwards. */
export const useUpdateAccountCurrency = () => {
  const queryClient = useQueryClient();
  const { refreshUserData } = useAuth();
  const notify = useNotify();

  return useMutation({
    mutationFn: (currencyId: number) =>
      authService.updateCurrentUser({ base_currency_id: currencyId }),
    onSuccess: async () => {
      await refreshUserData();
      void invalidatePortfolioData(queryClient);
      notify.success('Waluta konta zmieniona');
    },
    onError: notify.error,
  });
};

import { useQuery } from '@tanstack/react-query';
import { positionService } from '../services/positionService';

/**
 * Every portfolio merged per asset, in the account currency. Read from the stored prices
 * and rates: no refresh request and no polling (that is the per-portfolio screen's job).
 */
export const useAccountPositions = () => {
  return useQuery({
    queryKey: ['account-positions'],
    queryFn: positionService.getAccountPositions,
  });
};

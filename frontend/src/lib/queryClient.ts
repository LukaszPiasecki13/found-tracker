import { QueryClient } from '@tanstack/react-query';
import { isClientError } from './errors';

const MAX_RETRIES = 1;

/** Retries only failures that can pass on a second try (network, 5xx); a 4xx is final. */
export const shouldRetry = (failureCount: number, error: unknown): boolean =>
  !isClientError(error) && failureCount < MAX_RETRIES;

export const createQueryClient = (): QueryClient =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 1000 * 60 * 5,
        gcTime: 1000 * 60 * 10,
        retry: shouldRetry,
        refetchOnWindowFocus: false,
      },
    },
  });

// Every query that reads the ledger or its valuation. A change of operations, imports or
// portfolios rebuilds the ledger on the server, so all of them are stale at once.
const PORTFOLIO_DATA_KEYS = [
  ['pockets'],
  ['positions'],
  ['operations'],
  ['imports'],
  ['pocket-vectors'],
  ['account-vectors'],
  ['account-positions'],
  ['currency-split'],
] as const;

export const invalidatePortfolioData = (queryClient: QueryClient): Promise<void[]> =>
  Promise.all(
    PORTFOLIO_DATA_KEYS.map((queryKey) =>
      queryClient.invalidateQueries({ queryKey: [...queryKey] })
    )
  );

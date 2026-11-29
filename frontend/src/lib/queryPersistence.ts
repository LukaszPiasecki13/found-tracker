import {
  dehydrate,
  hydrate,
  type DehydratedState,
  type Query,
  type QueryClient,
} from '@tanstack/react-query';

// The last answers are kept in `localStorage` so the next start shows them at once while
// fresh ones load in the background (ADR-0024). Same storage as the tokens (ADR-0012), but
// only the valuation data, never credentials, and it is dropped on logout.
const STORAGE_KEY = 'fundtracker.query-cache.v1';
const MAX_AGE_MS = 1000 * 60 * 60 * 24;
const SAVE_DELAY_MS = 1000;

// Query keys worth showing before the network answers: the dashboard, the positions and
// the charts. Ledgers, imports and the like are cheap to wait for and large to store.
const PERSISTED_KEYS = new Set([
  'pockets',
  'positions',
  'pocket-vectors',
  'account-vectors',
  'currency-split',
]);

interface StoredCache {
  savedAt: number;
  state: DehydratedState;
}

type CacheStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const shouldPersist = (query: Query): boolean =>
  query.state.status === 'success' && PERSISTED_KEYS.has(String(query.queryKey[0]));

const isStoredCache = (value: unknown): value is StoredCache =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as StoredCache).savedAt === 'number' &&
  typeof (value as StoredCache).state === 'object' &&
  (value as StoredCache).state !== null;

/** Loads the saved answers into `client`; a missing, expired or damaged save is ignored. */
export const restoreQueryCache = (
  client: QueryClient,
  storage: CacheStorage = localStorage,
  now: () => number = Date.now
): void => {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) return;
    const stored: unknown = JSON.parse(raw);
    if (!isStoredCache(stored) || now() - stored.savedAt > MAX_AGE_MS) {
      storage.removeItem(STORAGE_KEY);
      return;
    }
    hydrate(client, stored.state);
  } catch {
    // A damaged save or unavailable storage only costs the head start.
    clearPersistedQueryCache(storage);
  }
};

/** Forgets the saved answers (logout: they belong to the previous user). */
export const clearPersistedQueryCache = (storage: CacheStorage = localStorage): void => {
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing saved, nothing to forget.
  }
};

/**
 * Saves the persisted-key answers shortly after every change of the cache. Returns the
 * function that stops saving. An empty cache (after `queryClient.clear()`) removes the save.
 */
export const persistQueryCache = (
  client: QueryClient,
  storage: CacheStorage = localStorage,
  now: () => number = Date.now
): (() => void) => {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const save = () => {
    timer = undefined;
    try {
      const state = dehydrate(client, { shouldDehydrateQuery: shouldPersist });
      if (state.queries.length === 0) {
        storage.removeItem(STORAGE_KEY);
        return;
      }
      const stored: StoredCache = { savedAt: now(), state };
      storage.setItem(STORAGE_KEY, JSON.stringify(stored));
    } catch {
      // A full or unavailable storage only costs the head start.
    }
  };

  const unsubscribe = client.getQueryCache().subscribe(() => {
    if (timer === undefined) timer = setTimeout(save, SAVE_DELAY_MS);
  });

  return () => {
    unsubscribe();
    if (timer !== undefined) clearTimeout(timer);
  };
};

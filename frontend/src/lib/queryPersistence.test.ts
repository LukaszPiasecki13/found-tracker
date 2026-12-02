import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearPersistedQueryCache, persistQueryCache, restoreQueryCache } from './queryPersistence';
import { tokenStorage } from './tokenStorage';

const STORAGE_KEY = 'fundtracker.query-cache.v1';

describe('query cache persistence', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('saves the dashboard and chart answers and restores them in a new client', () => {
    const client = new QueryClient();
    client.setQueryData(['pockets'], [{ id: 1, name: 'Main' }]);
    client.setQueryData(['pocket-vectors', 'Main'], { root: { value: [1, 2] } });
    const stop = persistQueryCache(client);
    client.setQueryData(['positions', 'Main'], [{ asset_id: 3 }]);
    vi.advanceTimersByTime(1000);
    stop();

    const restored = new QueryClient();
    restoreQueryCache(restored);

    expect(restored.getQueryData(['pockets'])).toEqual([{ id: 1, name: 'Main' }]);
    expect(restored.getQueryData(['positions', 'Main'])).toEqual([{ asset_id: 3 }]);
    expect(restored.getQueryData(['pocket-vectors', 'Main'])).toEqual({
      root: { value: [1, 2] },
    });
  });

  it('keeps ledgers, imports and failed queries out of the save', async () => {
    const client = new QueryClient();
    client.setQueryData(['operations', 'Main'], [{ id: 9 }]);
    client.setQueryData(['imports', 1], [{ id: 2 }]);
    await client
      .fetchQuery({
        queryKey: ['pockets', 'broken'],
        queryFn: () => Promise.reject(new Error('down')),
        retry: false,
      })
      .catch(() => undefined);
    client.setQueryData(['pockets'], []);
    const stop = persistQueryCache(client);
    client.setQueryData(['pockets'], [{ id: 1 }]);
    vi.advanceTimersByTime(1000);
    stop();

    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as {
      state: { queries: { queryKey: unknown[] }[] };
    };
    expect(saved.state.queries.map((query) => query.queryKey)).toEqual([['pockets']]);
  });

  it('does not save the account positions', () => {
    const client = new QueryClient();
    client.setQueryData(['account-positions'], { currency: 'PLN' });
    client.setQueryData(['pockets'], [{ id: 1 }]);
    const stop = persistQueryCache(client);
    client.setQueryData(['pockets'], [{ id: 2 }]);
    vi.advanceTimersByTime(1000);
    stop();

    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as {
      state: { queries: { queryKey: unknown[] }[] };
    };
    expect(saved.state.queries.map((query) => query.queryKey)).toEqual([['pockets']]);
  });

  it('writes once for a burst of changes', () => {
    const client = new QueryClient();
    const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() };
    const stop = persistQueryCache(client, storage);

    client.setQueryData(['pockets'], [1]);
    client.setQueryData(['pockets'], [2]);
    client.setQueryData(['positions', 'A'], [3]);
    vi.advanceTimersByTime(1000);
    stop();

    expect(storage.setItem).toHaveBeenCalledTimes(1);
  });

  it('removes the save when the cache is cleared', () => {
    const client = new QueryClient();
    client.setQueryData(['pockets'], [1]);
    const stop = persistQueryCache(client);
    client.setQueryData(['pockets'], [2]);
    vi.advanceTimersByTime(1000);
    expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();

    client.clear();
    vi.advanceTimersByTime(1000);
    stop();

    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('ignores and drops an expired save', () => {
    const client = new QueryClient();
    client.setQueryData(['pockets'], [1]);
    const now = Date.now();
    const stop = persistQueryCache(client, localStorage, () => now - 25 * 60 * 60 * 1000);
    client.setQueryData(['pockets'], [2]);
    vi.advanceTimersByTime(1000);
    stop();

    const restored = new QueryClient();
    restoreQueryCache(restored);

    expect(restored.getQueryData(['pockets'])).toBeUndefined();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it.each(['not json', '{"savedAt":"x"}', 'null', '{"savedAt":1,"state":null}'])(
    'survives a damaged save (%s)',
    (raw) => {
      localStorage.setItem(STORAGE_KEY, raw);
      const restored = new QueryClient();

      expect(() => restoreQueryCache(restored)).not.toThrow();

      expect(restored.getQueryCache().getAll()).toHaveLength(0);
    }
  );

  it('survives an unavailable storage', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    const client = new QueryClient();
    const stop = persistQueryCache(client, broken);
    client.setQueryData(['pockets'], [1]);

    expect(() => vi.advanceTimersByTime(1000)).not.toThrow();
    expect(() => restoreQueryCache(client, broken)).not.toThrow();
    expect(() => clearPersistedQueryCache(broken)).not.toThrow();
    stop();
  });

  it('is dropped with the tokens, whichever path ends the session', () => {
    localStorage.setItem(STORAGE_KEY, '{"savedAt":1,"state":{}}');
    tokenStorage.save('access', 'refresh');

    tokenStorage.clear();

    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(tokenStorage.getAccess()).toBeNull();
  });
});

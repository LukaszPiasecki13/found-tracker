import { AxiosError, AxiosHeaders } from 'axios';
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { invalidatePortfolioData, shouldRetry } from './queryClient';

const config = { headers: new AxiosHeaders() } as InternalAxiosRequestConfig;
const withStatus = (status: number) =>
  new AxiosError('x', 'ERR', config, {}, { status, statusText: '', headers: {}, config, data: {} } as AxiosResponse);

describe('shouldRetry', () => {
  it('does not repeat a request the server rejected as invalid', () => {
    expect(shouldRetry(0, withStatus(404))).toBe(false);
    expect(shouldRetry(0, withStatus(422))).toBe(false);
  });

  it('retries a server or network failure once', () => {
    expect(shouldRetry(0, withStatus(503))).toBe(true);
    expect(shouldRetry(1, withStatus(503))).toBe(false);
    expect(shouldRetry(0, new AxiosError('Network Error', 'ERR_NETWORK', config, {}))).toBe(true);
  });
});

describe('invalidatePortfolioData', () => {
  it('marks every ledger-derived query stale, charts included', async () => {
    const client = new QueryClient();
    const keys = [
      ['pockets'],
      ['positions', 'Main'],
      ['operations', 'Main'],
      ['imports', 1],
      ['pocket-vectors', 'Main', '2024-01-01', '2024-12-31'],
      ['account-vectors', '2024-01-01', '2024-12-31'],
      ['currency-split', null],
    ];
    keys.forEach((key) => client.setQueryData(key, { cached: true }));
    client.setQueryData(['currencies'], []);

    await invalidatePortfolioData(client);

    keys.forEach((key) => expect(client.getQueryState(key)?.isInvalidated).toBe(true));
    // Reference data does not depend on the ledger.
    expect(client.getQueryState(['currencies'])?.isInvalidated).toBe(false);
  });
});

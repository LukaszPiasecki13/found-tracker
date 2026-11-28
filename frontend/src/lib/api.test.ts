import axios, { AxiosError } from 'axios';
import type { InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api, { SESSION_EXPIRED_EVENT } from './api';
import { tokenStorage } from './tokenStorage';
import { axiosResponse } from '../test/axios';

type Handler = (config: InternalAxiosRequestConfig) => { status: number; data?: unknown };

const answer = (config: InternalAxiosRequestConfig, status: number, data: unknown = {}) => {
  const response = axiosResponse(config, status, data);
  return status < 400
    ? Promise.resolve(response)
    : Promise.reject(new AxiosError('Request failed', 'ERR_BAD_REQUEST', config, {}, response));
};

/** Replaces the network for `api`: every request goes through `handler`. */
const serve = (handler: Handler) => {
  const adapter = vi.fn((config: InternalAxiosRequestConfig) => {
    const { status, data } = handler(config);
    return answer(config, status, data);
  });
  api.defaults.adapter = adapter;
  return adapter;
};

const authHeader = (config: InternalAxiosRequestConfig) => config.headers.get('Authorization');

describe('api client', () => {
  const originalAdapter = api.defaults.adapter;

  beforeEach(() => {
    tokenStorage.save('old-access', 'old-refresh');
  });

  afterEach(() => {
    api.defaults.adapter = originalAdapter;
    vi.restoreAllMocks();
  });

  it('sends the access token', async () => {
    const adapter = serve(() => ({ status: 200 }));
    await api.get('/portfolios/');
    expect(authHeader(adapter.mock.calls[0][0])).toBe('Bearer old-access');
  });

  it('refreshes an expired token once and repeats the request with the new one', async () => {
    const refresh = vi
      .spyOn(axios, 'post')
      .mockResolvedValue({ data: { access: 'new-access', refresh: 'new-refresh' } });
    const adapter = serve((config) =>
      authHeader(config) === 'Bearer new-access' ? { status: 200, data: ['ok'] } : { status: 401 }
    );

    const response = await api.get('/portfolios/');

    expect(response.data).toEqual(['ok']);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh.mock.calls[0][1]).toEqual({ refresh: 'old-refresh' });
    expect(adapter).toHaveBeenCalledTimes(2);
    // The rotated refresh token is kept, or the session dies with the first one.
    expect(tokenStorage.getAccess()).toBe('new-access');
    expect(tokenStorage.getRefresh()).toBe('new-refresh');
  });

  it('shares one refresh between parallel requests', async () => {
    const refresh = vi.spyOn(axios, 'post').mockResolvedValue({ data: { access: 'new-access' } });
    serve((config) =>
      authHeader(config) === 'Bearer new-access' ? { status: 200 } : { status: 401 }
    );

    await Promise.all([api.get('/a'), api.get('/b'), api.get('/c')]);

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('passes a wrong password through to the form without refreshing', async () => {
    const refresh = vi.spyOn(axios, 'post');
    serve(() => ({ status: 401, data: { code: 'INVALID_CREDENTIALS' } }));

    await expect(api.post('/auth/login', {})).rejects.toMatchObject({ response: { status: 401 } });
    expect(refresh).not.toHaveBeenCalled();
    expect(tokenStorage.getAccess()).toBe('old-access');
  });

  it('ends the session when the refresh fails', async () => {
    vi.spyOn(axios, 'post').mockRejectedValue(new Error('refresh expired'));
    serve(() => ({ status: 401 }));
    const onExpired = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);

    await expect(api.get('/portfolios/')).rejects.toThrow('refresh expired');

    window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(tokenStorage.getAccess()).toBeNull();
    expect(tokenStorage.getRefresh()).toBeNull();
  });

  it('does not loop when the repeated request is still unauthorized', async () => {
    const refresh = vi.spyOn(axios, 'post').mockResolvedValue({ data: { access: 'new-access' } });
    const adapter = serve(() => ({ status: 401 }));

    await expect(api.get('/portfolios/')).rejects.toMatchObject({ response: { status: 401 } });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(adapter).toHaveBeenCalledTimes(2);
  });
});

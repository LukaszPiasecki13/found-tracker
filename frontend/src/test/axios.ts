import { AxiosError, AxiosHeaders } from 'axios';
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';

/** Axios objects for tests that need the library's own error shapes. */

export const requestConfig = (): InternalAxiosRequestConfig => ({ headers: new AxiosHeaders() });

export const axiosResponse = (
  config: InternalAxiosRequestConfig,
  status: number,
  data: unknown = {}
): AxiosResponse => ({ status, statusText: '', headers: {}, config, data });

/** What axios rejects with when the server answers with `status`. */
export const httpError = (status: number, data?: unknown): AxiosError => {
  const config = requestConfig();
  return new AxiosError(
    'Request failed',
    status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST,
    config,
    {},
    axiosResponse(config, status, data)
  );
};

/** What axios rejects with when no response arrived. */
export const networkError = (): AxiosError =>
  new AxiosError('Network Error', AxiosError.ERR_NETWORK, requestConfig(), {});

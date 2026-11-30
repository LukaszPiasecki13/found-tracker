import axios, { AxiosError } from 'axios';
import type { InternalAxiosRequestConfig } from 'axios';
import type { ApiError } from '../types/api';
import { tokenStorage } from './tokenStorage';
import { attachBackendWakeupInterceptors } from './backendWakeup';

const API_URL = import.meta.env.VITE_API_URL;

const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Shows the "server is starting" notice when the free host is slow to wake up.
attachBackendWakeupInterceptors(api);

// Request interceptor to add auth token
api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = tokenStorage.getAccess();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// One refresh at a time: parallel 401s wait for the same request instead of
// each spending (and racing on) the refresh token.
let pendingRefresh: Promise<string> | null = null;

export const refreshTokens = (): Promise<string> => {
  if (!pendingRefresh) {
    pendingRefresh = (async () => {
      const refreshToken = tokenStorage.getRefresh();
      if (!refreshToken) {
        throw new Error('No refresh token available');
      }
      // Plain axios, not `api`: a 401 here must not trigger another refresh.
      const response = await axios.post<{ access: string; refresh?: string }>(
        `${API_URL}/auth/token/refresh`,
        { refresh: refreshToken }
      );
      const { access, refresh } = response.data;
      // The backend issues a new pair; keeping the new refresh token is what
      // lets an active session outlive the first refresh token.
      tokenStorage.save(access, refresh);
      return access;
    })().finally(() => {
      pendingRefresh = null;
    });
  }
  return pendingRefresh;
};

// A 401 from the credential endpoints themselves (wrong password, ...) is a normal
// answer for the form, not an expired session: no refresh and no redirect,
// which would reload the page and wipe the form and its error message.
const AUTH_PATHS = ['/auth/login', '/auth/register', '/auth/token'];

const isAuthRequest = (url: string | undefined): boolean =>
  !!url && AUTH_PATHS.some((path) => url.startsWith(path));

/**
 * Fired on `window` when the session cannot be renewed. The HTTP layer knows neither the
 * router nor React state; `AuthContext` listens, drops the user and the cached data, and
 * `ProtectedRoute` sends the user to the login page (remembering where they were).
 */
export const SESSION_EXPIRED_EVENT = 'fundtracker:session-expired';

const endSession = (): void => {
  tokenStorage.clear();
  window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
};

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<ApiError>) => {
    // `_retry` is our own marker on the config axios hands back; axios does not type it.
    const originalRequest = error.config as
      (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined;

    if (
      error.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !isAuthRequest(originalRequest.url)
    ) {
      originalRequest._retry = true;

      try {
        const access = await refreshTokens();
        originalRequest.headers.set('Authorization', `Bearer ${access}`);
        return api(originalRequest);
      } catch (refreshError) {
        endSession();
        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(error);
  }
);

export default api;

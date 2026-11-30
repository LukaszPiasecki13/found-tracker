import type { AxiosInstance, AxiosProgressEvent, InternalAxiosRequestConfig } from 'axios';

/**
 * The backend runs on a free host that sleeps after inactivity. A request that is still
 * pending after this delay is treated as "the server is waking up" and the notice is shown.
 */
export const BACKEND_WAKEUP_DELAY_MS = 5_000;

type RequestCleanup = () => void;
type Listener = () => void;

const listeners = new Set<Listener>();
const pendingTimers = new Map<symbol, ReturnType<typeof setTimeout>>();
const slowRequests = new Set<symbol>();
let isBackendWakeupVisible = false;

const notifyIfChanged = (): void => {
  const nextValue = slowRequests.size > 0;
  if (nextValue === isBackendWakeupVisible) return;

  isBackendWakeupVisible = nextValue;
  listeners.forEach((listener) => listener());
};

export const subscribeToBackendWakeup = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getBackendWakeupSnapshot = (): boolean => isBackendWakeupVisible;

/** Marks a request as started; call the returned function when it finishes. */
export const startBackendRequest = (): RequestCleanup => {
  const requestId = Symbol('backend-request');
  const timer = setTimeout(() => {
    pendingTimers.delete(requestId);
    slowRequests.add(requestId);
    notifyIfChanged();
  }, BACKEND_WAKEUP_DELAY_MS);

  pendingTimers.set(requestId, timer);

  return () => {
    const pendingTimer = pendingTimers.get(requestId);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      pendingTimers.delete(requestId);
    }

    if (slowRequests.delete(requestId)) {
      notifyIfChanged();
    }
  };
};

export const resetBackendWakeupNotice = (): void => {
  pendingTimers.forEach((timer) => clearTimeout(timer));
  pendingTimers.clear();
  slowRequests.clear();
  notifyIfChanged();
};

export const attachBackendWakeupInterceptors = (client: AxiosInstance): void => {
  const cleanups = new WeakMap<InternalAxiosRequestConfig, RequestCleanup>();

  const finishRequest = (config?: InternalAxiosRequestConfig): void => {
    if (!config) return;
    cleanups.get(config)?.();
    cleanups.delete(config);
  };

  client.interceptors.request.use((config) => {
    const originalDownloadProgress = config.onDownloadProgress;

    // Start at dispatch time, before a possible CORS preflight: when the host is asleep
    // even the preflight stays pending.
    finishRequest(config);
    cleanups.set(config, startBackendRequest());

    // The first response bytes mean the server is awake, even if the body is still coming.
    config.onDownloadProgress = (event: AxiosProgressEvent) => {
      finishRequest(config);
      originalDownloadProgress?.(event);
    };

    return config;
  });

  client.interceptors.response.use(
    (response) => {
      finishRequest(response.config);
      return response;
    },
    (error: { config?: InternalAxiosRequestConfig }) => {
      finishRequest(error.config);
      return Promise.reject(error);
    }
  );
};

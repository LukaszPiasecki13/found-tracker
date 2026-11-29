// JWT pair storage. `localStorage` is a documented deviation from the security checklist
// (ADR-0012); every read and write of the tokens goes through this module so a later move
// to httpOnly cookies touches one file.
import { clearPersistedQueryCache } from './queryPersistence';

const ACCESS_KEY = 'access';
const REFRESH_KEY = 'refresh';

export const tokenStorage = {
  getAccess(): string | null {
    return localStorage.getItem(ACCESS_KEY);
  },

  getRefresh(): string | null {
    return localStorage.getItem(REFRESH_KEY);
  },

  /** Stores a new pair; the refresh token is kept when the server did not rotate it. */
  save(access: string, refresh?: string): void {
    localStorage.setItem(ACCESS_KEY, access);
    if (refresh) {
      localStorage.setItem(REFRESH_KEY, refresh);
    }
  },

  /** Forgets the tokens and, with them, the saved answers that belonged to that user. */
  clear(): void {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
    clearPersistedQueryCache();
  },
};

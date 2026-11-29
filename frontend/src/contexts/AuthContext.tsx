/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useSnackbar } from 'notistack';
import { authService } from '../services/authService';
import type { UserProfile, LoginRequest, RegisterRequest } from '../types/api';
import { SESSION_EXPIRED_EVENT, refreshTokens } from '../lib/api';
import { getErrorMessage, isClientError } from '../lib/errors';
import { clearPersistedQueryCache } from '../lib/queryPersistence';
import { tokenStorage } from '../lib/tokenStorage';

interface AuthContextType {
  user: UserProfile | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  /** Logs in and navigates to `redirectTo` (the page the user was sent away from). */
  login: (credentials: LoginRequest, redirectTo?: string) => Promise<void>;
  register: (userData: RegisterRequest) => Promise<void>;
  logout: () => void;
  refreshUserData: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// The access token lives 30 minutes (backend default); renew it before it runs out.
const TOKEN_REFRESH_INTERVAL_MS = 1000 * 60 * 20;

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(null);
  // Only a stored token needs checking; without one the answer is known at once.
  const [isLoading, setIsLoading] = useState(() => tokenStorage.getAccess() !== null);
  const { enqueueSnackbar } = useSnackbar();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  /** Forgets the user, the tokens and every cached answer of the previous session. */
  const resetSession = useCallback(() => {
    tokenStorage.clear();
    setUser(null);
    queryClient.clear();
    clearPersistedQueryCache();
  }, [queryClient]);

  // Restore the session from a stored token on mount.
  useEffect(() => {
    if (tokenStorage.getAccess() === null) return;
    let isCancelled = false;

    authService
      .getCurrentUser()
      .then((userData) => {
        if (!isCancelled) setUser(userData);
      })
      .catch((error: unknown) => {
        console.error('Failed to fetch user data:', error);
        // A rejected token ends the session; a network or server failure keeps the
        // tokens so the next attempt can still use them.
        if (isClientError(error)) tokenStorage.clear();
      })
      .finally(() => {
        if (!isCancelled) setIsLoading(false);
      });

    return () => {
      isCancelled = true;
    };
  }, []);

  // The HTTP layer could not renew the session (see `lib/api.ts`).
  useEffect(() => {
    const onSessionExpired = () => {
      resetSession();
      enqueueSnackbar('Sesja wygasła — zaloguj się ponownie', { variant: 'warning' });
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onSessionExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onSessionExpired);
  }, [resetSession, enqueueSnackbar]);

  // Renew the access token before it expires while someone is logged in.
  const isLoggedIn = user !== null;
  useEffect(() => {
    if (!isLoggedIn) return;

    const refreshInterval = setInterval(() => {
      refreshTokens().catch((error: unknown) => {
        console.error('Token refresh failed:', error);
        window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
      });
    }, TOKEN_REFRESH_INTERVAL_MS);

    return () => clearInterval(refreshInterval);
  }, [isLoggedIn]);

  const login = useCallback(
    async (credentials: LoginRequest, redirectTo = '/') => {
      try {
        const { access, refresh } = await authService.login(credentials);
        tokenStorage.save(access, refresh);
        // Nothing cached for a previous user may leak into this session.
        queryClient.clear();
        const userData = await authService.getCurrentUser();
        setUser(userData);
        enqueueSnackbar('Zalogowano pomyślnie', { variant: 'success' });
        navigate(redirectTo, { replace: true });
      } catch (error: unknown) {
        tokenStorage.clear();
        enqueueSnackbar(getErrorMessage(error), { variant: 'error' });
        throw error;
      }
    },
    [enqueueSnackbar, navigate, queryClient]
  );

  const register = useCallback(
    async (userData: RegisterRequest) => {
      try {
        await authService.register(userData);
        enqueueSnackbar('Konto utworzone pomyślnie. Możesz się teraz zalogować.', {
          variant: 'success',
        });
        navigate('/login');
      } catch (error) {
        enqueueSnackbar(getErrorMessage(error), { variant: 'error' });
        throw error;
      }
    },
    [enqueueSnackbar, navigate]
  );

  const logout = useCallback(() => {
    resetSession();
    enqueueSnackbar('Wylogowano pomyślnie', { variant: 'info' });
    navigate('/login');
  }, [resetSession, enqueueSnackbar, navigate]);

  const refreshUserData = useCallback(async () => {
    try {
      setUser(await authService.getCurrentUser());
    } catch (error) {
      console.error('Failed to refresh user data:', error);
    }
  }, []);

  // Memoized: every `useAuth()` consumer re-renders when this object changes.
  const value = useMemo<AuthContextType>(
    () => ({
      user,
      isAuthenticated: user !== null,
      isLoading,
      login,
      register,
      logout,
      refreshUserData,
    }),
    [user, isLoading, login, register, logout, refreshUserData]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

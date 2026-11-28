import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from './AuthContext';
import ProtectedRoute from '../components/ProtectedRoute';
import LoginPage from '../pages/LoginPage';
import { SESSION_EXPIRED_EVENT } from '../lib/api';
import { tokenStorage } from '../lib/tokenStorage';
import { authService } from '../services/authService';
import { renderWithProviders } from '../test/render';
import type { UserProfile } from '../types/api';

vi.mock('../services/authService', () => ({
  authService: {
    login: vi.fn(),
    register: vi.fn(),
    getCurrentUser: vi.fn(),
    logout: vi.fn(),
  },
}));

const user: UserProfile = { id: 1, email: 'jan@example.com', is_active: true };
const mocked = vi.mocked(authService);

const Where = () => {
  const { pathname, search } = useLocation();
  return <output aria-label="adres">{`${pathname}${search}`}</output>;
};

// One AuthProvider for the whole route tree, like in App.tsx.
const renderApp = (route: string) =>
  renderWithProviders(
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route
          path="/secret/*"
          element={
            <ProtectedRoute>
              <h1>Sekret</h1>
              <Where />
            </ProtectedRoute>
          }
        />
      </Routes>
    </AuthProvider>,
    { route }
  );

const fillAndSubmit = async (password: string) => {
  await userEvent.type(await screen.findByLabelText(/email/i), 'jan@example.com');
  await userEvent.type(screen.getByLabelText(/hasło/i), password);
  await userEvent.click(screen.getByRole('button', { name: 'Zaloguj' }));
};

const unauthorized = () => Object.assign(new Error('401'), { isAxiosError: true, response: { status: 401 } });

describe('auth flow', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('sends an anonymous visitor to the login page', async () => {
    renderApp('/secret/a');
    expect(await screen.findByRole('heading', { name: 'Zaloguj się' })).toBeInTheDocument();
    expect(screen.queryByText('Sekret')).not.toBeInTheDocument();
  });

  it('returns to the page the visitor came for after logging in', async () => {
    mocked.login.mockResolvedValue({ access: 'a', refresh: 'r' });
    mocked.getCurrentUser.mockResolvedValue(user);
    renderApp('/secret/deep?tab=2');

    await fillAndSubmit('secret123');

    expect(await screen.findByRole('heading', { name: 'Sekret' })).toBeInTheDocument();
    expect(mocked.login).toHaveBeenCalledWith({ email: 'jan@example.com', password: 'secret123' });
    // Back on the page (and query) the visitor asked for, not on the dashboard.
    expect(screen.getByLabelText('adres')).toHaveTextContent('/secret/deep?tab=2');
    expect(tokenStorage.getAccess()).toBe('a');
  });

  it('keeps the form filled in and no tokens after a wrong password', async () => {
    mocked.login.mockRejectedValue(new Error('Nieprawidłowy e-mail lub hasło'));
    renderApp('/secret/a');

    await fillAndSubmit('wrong');

    expect(await screen.findByText('Nieprawidłowy e-mail lub hasło')).toBeInTheDocument();
    expect(screen.getByLabelText(/email/i)).toHaveValue('jan@example.com');
    expect(screen.getByRole('button', { name: 'Zaloguj' })).toBeEnabled();
    expect(tokenStorage.getAccess()).toBeNull();
  });

  it('restores the session from a stored token', async () => {
    tokenStorage.save('a', 'r');
    mocked.getCurrentUser.mockResolvedValue(user);
    renderApp('/secret/a');
    expect(await screen.findByRole('heading', { name: 'Sekret' })).toBeInTheDocument();
  });

  it('drops a token the server rejects', async () => {
    tokenStorage.save('stale', 'r');
    mocked.getCurrentUser.mockRejectedValue(unauthorized());
    renderApp('/secret/a');
    expect(await screen.findByRole('heading', { name: 'Zaloguj się' })).toBeInTheDocument();
    expect(tokenStorage.getAccess()).toBeNull();
  });

  it('keeps the tokens when the server is only unreachable', async () => {
    tokenStorage.save('a', 'r');
    mocked.getCurrentUser.mockRejectedValue(new Error('Network Error'));
    renderApp('/secret/a');
    expect(await screen.findByRole('heading', { name: 'Zaloguj się' })).toBeInTheDocument();
    expect(tokenStorage.getAccess()).toBe('a');
  });

  it('ends the session when the HTTP layer reports it expired', async () => {
    tokenStorage.save('a', 'r');
    mocked.getCurrentUser.mockResolvedValue(user);
    renderApp('/secret/a');
    await screen.findByRole('heading', { name: 'Sekret' });

    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));

    expect(await screen.findByRole('heading', { name: 'Zaloguj się' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Sesja wygasła — zaloguj się ponownie')).toBeInTheDocument());
    expect(tokenStorage.getAccess()).toBeNull();
  });
});

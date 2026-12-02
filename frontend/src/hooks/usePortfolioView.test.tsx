import { renderHook } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuth } from '../contexts/AuthContext';
import { loadLastView, saveLastView } from '../lib/portfolioView';
import { pocketService } from '../services/pocketService';
import { createTestQueryClient } from '../test/render';
import { pocket, userProfile } from '../test/factories';
import { usePortfolioView } from './usePortfolioView';

vi.mock('../contexts/AuthContext');
vi.mock('../services/pocketService');

const renderAt = (route: string) => {
  const queryClient = createTestQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
  return renderHook(() => usePortfolioView(), { wrapper });
};

beforeEach(() => {
  vi.mocked(useAuth).mockReturnValue({ user: userProfile({ id: 1 }) } as ReturnType<
    typeof useAuth
  >);
  vi.mocked(pocketService.getPockets).mockResolvedValue([pocket({ name: 'IKE' })]);
});

afterEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
});

describe('usePortfolioView', () => {
  it('follows the URL and remembers it', () => {
    const { result } = renderAt('/pockets/IKE/history');

    expect(result.current).toEqual({ kind: 'pocket', name: 'IKE' });
    expect(loadLastView(1)).toEqual({ kind: 'pocket', name: 'IKE' });
  });

  it('reads /pockets/portfolio as the portfolio of that name', () => {
    const { result } = renderAt('/pockets/portfolio');

    expect(result.current).toEqual({ kind: 'pocket', name: 'portfolio' });
  });

  it('shows the last view outside the portfolio routes', async () => {
    saveLastView(1, { kind: 'pocket', name: 'IKE' });
    const { result } = renderAt('/charts');

    await vi.waitFor(() => expect(pocketService.getPockets).toHaveBeenCalled());
    expect(result.current).toEqual({ kind: 'pocket', name: 'IKE' });
  });

  it('falls back to all portfolios when the saved one no longer exists', async () => {
    saveLastView(1, { kind: 'pocket', name: 'Gone' });
    const { result } = renderAt('/');

    await vi.waitFor(() => expect(result.current).toEqual({ kind: 'aggregate' }));
  });

  it('keeps the saved portfolio while the list is loading', () => {
    vi.mocked(pocketService.getPockets).mockReturnValue(new Promise(() => undefined));
    saveLastView(1, { kind: 'pocket', name: 'Gone' });
    const { result } = renderAt('/');

    expect(result.current).toEqual({ kind: 'pocket', name: 'Gone' });
    expect(loadLastView(1)).toEqual({ kind: 'pocket', name: 'Gone' });
  });

  it('shows all portfolios without a saved view', () => {
    const { result } = renderAt('/');

    expect(result.current).toEqual({ kind: 'aggregate' });
  });
});

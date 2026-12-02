import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Outlet } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import AppRoutes from './AppRoutes';

vi.mock('./components/ProtectedRoute', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('./components/MainLayout', () => ({ default: () => <Outlet /> }));
vi.mock('./pages/LoginPage', () => ({ default: () => <div>login page</div> }));
vi.mock('./pages/RegisterPage', () => ({ default: () => <div>register page</div> }));
vi.mock('./pages/DashboardPage', () => ({ default: () => <div>dashboard page</div> }));
vi.mock('./pages/ChartsPage', () => ({ default: () => <div>charts page</div> }));
vi.mock('./pages/AggregatePortfolioPage', () => ({ default: () => <div>aggregate page</div> }));
vi.mock('./pages/AggregateHistoryPage', () => ({
  default: () => <div>aggregate history page</div>,
}));
vi.mock('./pages/PocketDetailsPage', () => ({ default: () => <div>details page</div> }));
vi.mock('./pages/PocketHistoryPage', () => ({ default: () => <div>history page</div> }));

const renderAt = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <AppRoutes />
    </MemoryRouter>
  );

describe('AppRoutes', () => {
  it('renders the charts page on /charts', async () => {
    renderAt('/charts');
    expect(await screen.findByText('charts page')).toBeInTheDocument();
  });

  it.each([
    '/account/charts',
    '/pockets/IKE/charts',
    '/compare',
    '/operations',
    '/pockets/a%25b/charts',
  ])('sends the removed route %s to the dashboard', async (url) => {
    renderAt(url);
    expect(await screen.findByText('dashboard page')).toBeInTheDocument();
  });

  it('keeps the portfolio pages', async () => {
    renderAt('/pockets/IKE/history');
    expect(await screen.findByText('history page')).toBeInTheDocument();
  });

  it('renders the all-portfolios pages', async () => {
    renderAt('/portfolio');
    expect(await screen.findByText('aggregate page')).toBeInTheDocument();
  });

  it('renders the all-portfolios history', async () => {
    renderAt('/portfolio/history');
    expect(await screen.findByText('aggregate history page')).toBeInTheDocument();
  });

  it('keeps a portfolio named "portfolio" on its own page', async () => {
    renderAt('/pockets/portfolio');
    expect(await screen.findByText('details page')).toBeInTheDocument();
  });

  it('renders the portfolio details on /pockets/:slug', async () => {
    renderAt('/pockets/IKE');
    expect(await screen.findByText('details page')).toBeInTheDocument();
  });
});

import { screen } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import Sidebar from './Sidebar';
import { useAuth } from '../../contexts/AuthContext';
import { saveLastView } from '../../lib/portfolioView';
import { pocket, userProfile } from '../../test/factories';
import { renderWithProviders } from '../../test/render';

const mocks = vi.hoisted(() => ({ usePockets: vi.fn() }));

vi.mock('../../hooks/usePockets', () => ({ usePockets: mocks.usePockets }));
vi.mock('../../contexts/AuthContext');
vi.mock('./UserMenu', () => ({ default: () => <div /> }));

const renderSidebar = (route = '/', { collapsed = false }: { collapsed?: boolean } = {}) =>
  renderWithProviders(
    <Sidebar isOpen isDesktop onClose={vi.fn()} collapsed={collapsed} onOpenSettings={vi.fn()} />,
    { route }
  );

describe('Sidebar', () => {
  beforeEach(() => {
    vi.mocked(useAuth).mockReturnValue({ user: userProfile({ id: 1 }) } as ReturnType<
      typeof useAuth
    >);
    mocks.usePockets.mockReturnValue({
      data: [pocket({ id: 1, name: 'Moje IKE' })],
      isLoading: false,
      error: null,
    });
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('has no portfolios section any more', () => {
    renderSidebar('/');

    expect(screen.queryByRole('button', { name: /Moje portfele/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Moje IKE' })).not.toBeInTheDocument();
  });

  it('has the dashboard, the charts and the items of the all-portfolios view', () => {
    renderSidebar('/portfolio');

    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'Wykresy' })).toHaveAttribute('href', '/charts');
    expect(screen.getByRole('link', { name: 'Przegląd i walory' })).toHaveAttribute(
      'href',
      '/portfolio'
    );
    expect(screen.getByRole('link', { name: 'Historia operacji' })).toHaveAttribute(
      'href',
      '/portfolio/history'
    );
    expect(screen.queryByRole('link', { name: 'Operacje' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Porównaj portfele' })).not.toBeInTheDocument();
  });

  it('shows the contextual items on the dashboard too, for all portfolios by default', () => {
    renderSidebar('/');

    expect(screen.getByRole('link', { name: 'Przegląd i walory' })).toHaveAttribute(
      'href',
      '/portfolio'
    );
  });

  it('points the contextual items at the selected portfolio', () => {
    renderSidebar('/pockets/Moje%20IKE');

    expect(screen.getByRole('link', { name: 'Przegląd i walory' })).toHaveAttribute(
      'href',
      '/pockets/Moje%20IKE'
    );
    expect(screen.getByRole('link', { name: 'Historia operacji' })).toHaveAttribute(
      'href',
      '/pockets/Moje%20IKE/history'
    );
  });

  it('follows the last view on a page outside the portfolio routes', () => {
    saveLastView(1, { kind: 'pocket', name: 'Moje IKE' });
    renderSidebar('/charts');

    expect(screen.getByRole('link', { name: 'Historia operacji' })).toHaveAttribute(
      'href',
      '/pockets/Moje%20IKE/history'
    );
  });

  it('falls back to all portfolios when the saved one is gone', () => {
    saveLastView(1, { kind: 'pocket', name: 'Skasowany' });
    renderSidebar('/charts');

    expect(screen.getByRole('link', { name: 'Przegląd i walory' })).toHaveAttribute(
      'href',
      '/portfolio'
    );
  });

  it('marks the charts item as selected on /charts', () => {
    renderSidebar('/charts');
    expect(screen.getByRole('link', { name: 'Wykresy' })).toHaveClass('Mui-selected');
    expect(screen.getByRole('link', { name: 'Dashboard' })).not.toHaveClass('Mui-selected');
    expect(screen.getByRole('link', { name: 'Przegląd i walory' })).not.toHaveClass('Mui-selected');
  });

  it('marks only the dashboard as selected on /', () => {
    renderSidebar('/');
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveClass('Mui-selected');
    expect(screen.getByRole('link', { name: 'Wykresy' })).not.toHaveClass('Mui-selected');
  });

  it('marks only the history item as selected on the aggregate history', () => {
    renderSidebar('/portfolio/history');
    expect(screen.getByRole('link', { name: 'Historia operacji' })).toHaveClass('Mui-selected');
    expect(screen.getByRole('link', { name: 'Przegląd i walory' })).not.toHaveClass('Mui-selected');
    expect(screen.getByRole('link', { name: 'Dashboard' })).not.toHaveClass('Mui-selected');
  });

  it('marks the history of a portfolio, not its overview, on the sub-page', () => {
    renderSidebar('/pockets/Moje%20IKE/history');
    expect(screen.getByRole('link', { name: 'Historia operacji' })).toHaveClass('Mui-selected');
    expect(screen.getByRole('link', { name: 'Przegląd i walory' })).not.toHaveClass('Mui-selected');
  });

  it('keeps every item reachable, with a tooltip label, when collapsed', () => {
    renderSidebar('/portfolio', { collapsed: true });

    for (const name of ['Dashboard', 'Wykresy', 'Przegląd i walory', 'Historia operacji']) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument();
    }
  });
});

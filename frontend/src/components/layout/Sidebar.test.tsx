import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import Sidebar from './Sidebar';
import { pocket } from '../../test/factories';
import { renderWithProviders } from '../../test/render';

const mocks = vi.hoisted(() => ({ usePockets: vi.fn() }));

vi.mock('../../hooks/usePockets', () => ({ usePockets: mocks.usePockets }));
vi.mock('./UserMenu', () => ({ default: () => <div /> }));

const renderSidebar = (route = '/') =>
  renderWithProviders(
    <Sidebar isOpen isDesktop onClose={vi.fn()} collapsed={false} onOpenSettings={vi.fn()} />,
    { route }
  );

describe('Sidebar', () => {
  beforeEach(() => {
    mocks.usePockets.mockReturnValue({
      data: [pocket({ id: 1, name: 'Moje IKE' })],
      isLoading: false,
      error: null,
    });
  });

  it('has the dashboard and a single charts item', () => {
    renderSidebar();
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'Wykresy' })).toHaveAttribute('href', '/charts');
    expect(screen.queryByRole('link', { name: 'Operacje' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Porównaj portfele' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Wykresy konta' })).not.toBeInTheDocument();
  });

  it('still links the portfolios to their pages', async () => {
    renderSidebar();
    await userEvent.click(screen.getByRole('button', { name: /Moje portfele/ }));
    expect(screen.getByRole('link', { name: 'Moje IKE' })).toHaveAttribute(
      'href',
      '/pockets/Moje%20IKE'
    );
  });

  it('marks the charts item as selected on /charts', () => {
    renderSidebar('/charts');
    expect(screen.getByRole('link', { name: 'Wykresy' })).toHaveClass('Mui-selected');
    expect(screen.getByRole('link', { name: 'Dashboard' })).not.toHaveClass('Mui-selected');
  });

  it('marks only the dashboard as selected on /', () => {
    renderSidebar('/');
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveClass('Mui-selected');
    expect(screen.getByRole('link', { name: 'Wykresy' })).not.toHaveClass('Mui-selected');
  });
});

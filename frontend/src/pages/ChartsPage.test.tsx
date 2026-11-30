import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ChartsPage from './ChartsPage';
import { pocket } from '../test/factories';
import { renderWithProviders } from '../test/render';

const mocks = vi.hoisted(() => ({ usePockets: vi.fn() }));

vi.mock('../hooks/usePockets', () => ({ usePockets: mocks.usePockets }));
// A text field stands in for each tab's own state.
vi.mock('../components/charts/PortfolioChartsTab', () => ({
  default: (props: { pockets: { name: string }[] }) => (
    <div data-testid="charts-tab">
      {props.pockets.length}
      <input aria-label="charts-state" />
    </div>
  ),
}));
vi.mock('../components/charts/ComparisonTab', () => ({
  default: () => (
    <div data-testid="comparison-tab">
      <input aria-label="comparison-state" />
    </div>
  ),
}));

const ready = (data = [pocket({ id: 1, name: 'One' })]) =>
  mocks.usePockets.mockReturnValue({ data, isLoading: false, error: null, refetch: vi.fn() });

describe('ChartsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ready();
  });

  it('opens on the charts tab and does not build the comparison yet', () => {
    renderWithProviders(<ChartsPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'Wykresy' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Wykresy' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('charts-tab')).toBeVisible();
    expect(screen.queryByTestId('comparison-tab')).not.toBeInTheDocument();
  });

  it('passes the portfolios to the tab', () => {
    ready([pocket({ id: 1, name: 'One' }), pocket({ id: 2, name: 'Two' })]);
    renderWithProviders(<ChartsPage />);
    expect(screen.getByTestId('charts-tab')).toHaveTextContent('2');
  });

  it('switches to the comparison and keeps the state of both tabs', async () => {
    renderWithProviders(<ChartsPage />);
    await userEvent.type(screen.getByLabelText('charts-state', { selector: 'input' }), 'abc');

    await userEvent.click(screen.getByRole('tab', { name: 'Porównanie' }));
    expect(screen.getByTestId('comparison-tab')).toBeVisible();
    expect(screen.getByTestId('charts-tab')).not.toBeVisible();
    await userEvent.type(screen.getByLabelText('comparison-state'), 'xyz');

    await userEvent.click(screen.getByRole('tab', { name: 'Wykresy' }));
    expect(screen.getByLabelText('charts-state')).toHaveValue('abc');
    await userEvent.click(screen.getByRole('tab', { name: 'Porównanie' }));
    expect(screen.getByLabelText('comparison-state')).toHaveValue('xyz');
  });

  it('shows the error with a retry while the tabs stay available', () => {
    mocks.usePockets.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error('boom'),
      refetch: vi.fn(),
    });
    renderWithProviders(<ChartsPage />);
    expect(screen.getByText(/Błąd podczas ładowania portfeli/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Spróbuj ponownie' })).toBeInTheDocument();
    expect(screen.getByTestId('charts-tab')).toBeInTheDocument();
  });

  it('shows a spinner while the portfolios load', () => {
    mocks.usePockets.mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    });
    renderWithProviders(<ChartsPage />);
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });
});

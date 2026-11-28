import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ErrorBoundary from './ErrorBoundary';

const Bomb = ({ explode }: { explode: boolean }) => {
  if (explode) throw new Error('kaboom');
  return <p>działa</p>;
};

describe('ErrorBoundary', () => {
  beforeEach(() => {
    // React and the boundary log the caught error; keep the test output readable.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders children when nothing fails', () => {
    render(
      <ErrorBoundary>
        <Bomb explode={false} />
      </ErrorBoundary>
    );
    expect(screen.getByText('działa')).toBeInTheDocument();
  });

  it('shows a friendly message instead of a white screen', () => {
    render(
      <ErrorBoundary variant="page">
        <Bomb explode />
      </ErrorBoundary>
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Coś poszło nie tak');
  });

  it('lets the user retry a page', async () => {
    let explode = true;
    const Flaky = () => <Bomb explode={explode} />;
    render(
      <ErrorBoundary variant="page">
        <Flaky />
      </ErrorBoundary>
    );
    explode = false;
    await userEvent.click(screen.getByRole('button', { name: 'Spróbuj ponownie' }));
    expect(screen.getByText('działa')).toBeInTheDocument();
  });

  it('recovers when the reset key changes, e.g. on navigation', () => {
    const { rerender } = render(
      <ErrorBoundary variant="page" resetKey="/a">
        <Bomb explode />
      </ErrorBoundary>
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();

    rerender(
      <ErrorBoundary variant="page" resetKey="/b">
        <Bomb explode={false} />
      </ErrorBoundary>
    );
    expect(screen.getByText('działa')).toBeInTheDocument();
  });
});

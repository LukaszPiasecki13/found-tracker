import { describe, expect, it } from 'vitest';
import { MAX_PENDING_POLLS, PENDING_POLL_INTERVAL_MS, pendingPollInterval } from './usePockets';
import type { Pocket } from '../types/api';

const pocket = (returnPending: boolean): Pocket =>
  ({ id: 1, name: 'Main', return_pending: returnPending }) as Pocket;

describe('pendingPollInterval', () => {
  it('reads again soon while a return waits for its price history', () => {
    expect(pendingPollInterval([pocket(false), pocket(true)], 0)).toBe(PENDING_POLL_INTERVAL_MS);
  });

  it('stops when no return is pending, or no data yet', () => {
    expect(pendingPollInterval([pocket(false)], 0)).toBe(false);
    expect(pendingPollInterval([], 0)).toBe(false);
    expect(pendingPollInterval(undefined, 0)).toBe(false);
  });

  it('gives up after the polls of one run are used', () => {
    expect(pendingPollInterval([pocket(true)], MAX_PENDING_POLLS - 1)).toBe(
      PENDING_POLL_INTERVAL_MS
    );
    expect(pendingPollInterval([pocket(true)], MAX_PENDING_POLLS)).toBe(false);
  });
});

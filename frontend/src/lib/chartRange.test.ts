import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';

import { INVESTMENT_START } from './constants';
import { defaultRangeStart, earliestOperationDate, resolveRangeStart } from './chartRange';

const TODAY = '2026-11-30';
const day = (iso: string) => dayjs(iso).format('YYYY-MM-DD');

describe('defaultRangeStart', () => {
  it('starts the account at the investment start, whatever the operations', () => {
    expect(
      defaultRangeStart({
        selectedCount: 0,
        operationDates: ['2024-03-05'],
        operationsLoaded: true,
        today: TODAY,
      })
    ).toBe(INVESTMENT_START);
    expect(
      defaultRangeStart({
        selectedCount: 0,
        operationDates: [],
        operationsLoaded: false,
        today: TODAY,
      })
    ).toBe(INVESTMENT_START);
  });

  it('starts at the earliest operation of the selected portfolios', () => {
    const dates = ['2024-06-01', '2024-03-05T23:30:00Z', '2025-01-10'];
    expect(
      defaultRangeStart({
        selectedCount: 2,
        operationDates: dates,
        operationsLoaded: true,
        today: TODAY,
      })
    ).toBe(day('2024-03-05T23:30:00Z'));
  });

  it('handles a single operation', () => {
    expect(
      defaultRangeStart({
        selectedCount: 1,
        operationDates: ['2025-01-10'],
        operationsLoaded: true,
        today: TODAY,
      })
    ).toBe('2025-01-10');
  });

  it('falls back to one year back when the selection has no operations', () => {
    expect(
      defaultRangeStart({
        selectedCount: 1,
        operationDates: [],
        operationsLoaded: true,
        today: TODAY,
      })
    ).toBe('2025-11-30');
    expect(
      defaultRangeStart({
        selectedCount: 1,
        operationDates: [],
        operationsLoaded: true,
        today: '2024-02-29',
      })
    ).toBe('2023-02-28');
  });

  it('is empty while the operations of a selection are loading', () => {
    expect(
      defaultRangeStart({
        selectedCount: 1,
        operationDates: [],
        operationsLoaded: false,
        today: TODAY,
      })
    ).toBe('');
  });
});

describe('earliestOperationDate', () => {
  it('returns null without operations', () => {
    expect(earliestOperationDate([])).toBeNull();
  });

  it('formats the earliest day in local time, unsorted input', () => {
    expect(earliestOperationDate(['2025-02-01', '2024-03-05T23:30:00Z', '2024-12-01'])).toBe(
      day('2024-03-05T23:30:00Z')
    );
  });
});

describe('resolveRangeStart', () => {
  it('keeps the start the user chose', () => {
    expect(resolveRangeStart('2024-01-01', '2023-10-01')).toBe('2024-01-01');
  });

  it('uses the default until the user chooses', () => {
    expect(resolveRangeStart(null, '2023-10-01')).toBe('2023-10-01');
  });

  it('treats an empty string as a user choice', () => {
    expect(resolveRangeStart('', '2023-10-01')).toBe('');
  });
});

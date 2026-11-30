import dayjs from 'dayjs';

import { INVESTMENT_START } from './constants';

const DATE_FORMAT = 'YYYY-MM-DD';

/** The earliest of the dates as a local `YYYY-MM-DD` day, or `null` when there are none. */
export const earliestOperationDate = (operationDates: ReadonlyArray<string>): string | null => {
  if (operationDates.length === 0) return null;
  const earliest = operationDates.reduce((min, date) =>
    dayjs(date).isBefore(dayjs(min)) ? date : min
  );
  return dayjs(earliest).format(DATE_FORMAT);
};

interface DefaultRangeStartArgs {
  /** Number of selected portfolios; 0 means the whole account. */
  selectedCount: number;
  /** Dates of the operations of the selected portfolios. */
  operationDates: ReadonlyArray<string>;
  operationsLoaded: boolean;
  /** Today as `YYYY-MM-DD`. */
  today: string;
}

/**
 * Default start of the chart range: the investment start for the account, otherwise the first
 * operation of the selection. It is empty until operations load, so no request goes out for a
 * range that is replaced a moment later.
 */
export const defaultRangeStart = ({
  selectedCount,
  operationDates,
  operationsLoaded,
  today,
}: DefaultRangeStartArgs): string => {
  if (selectedCount === 0) return INVESTMENT_START;
  if (!operationsLoaded) return '';
  return (
    earliestOperationDate(operationDates) ?? dayjs(today).subtract(1, 'year').format(DATE_FORMAT)
  );
};

/** The start the user picked, or the default while they have not picked one. */
export const resolveRangeStart = (userStart: string | null, defaultStart: string): string =>
  userStart ?? defaultStart;

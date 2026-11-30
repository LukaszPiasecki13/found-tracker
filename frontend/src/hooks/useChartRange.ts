import { useState } from 'react';
import dayjs from 'dayjs';

import { defaultRangeStart, resolveRangeStart } from '../lib/chartRange';
import { useOperations } from './useOperations';

const DATE_FORMAT = 'YYYY-MM-DD';

/**
 * Date range of one chart panel. The start follows the selected portfolios (earliest operation)
 * until the user picks a start date; the end defaults to today.
 */
export const useChartRange = (portfolioIds: readonly number[]) => {
  const { data: operations, isLoading } = useOperations();
  // null until the user picks a start date; then the default no longer applies
  const [userStartDate, setUserStartDate] = useState<string | null>(null);
  const [endDate, setEndDate] = useState(() => dayjs().format(DATE_FORMAT));

  const operationDates = (operations ?? [])
    .filter((operation) => portfolioIds.includes(operation.portfolio_id))
    .map((operation) => operation.operation_date);

  const startDate = resolveRangeStart(
    userStartDate,
    defaultRangeStart({
      selectedCount: portfolioIds.length,
      operationDates,
      operationsLoaded: !isLoading,
      today: dayjs().format(DATE_FORMAT),
    })
  );

  // Changing only the end must not freeze the start that is currently displayed.
  const setRange = (start: string, end: string) => {
    if (start !== startDate) setUserStartDate(start);
    setEndDate(end);
  };

  return { startDate, endDate, setRange };
};

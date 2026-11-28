import { useQueries, useQuery } from '@tanstack/react-query';
import { analyticsService } from '../services/analyticsService';

interface PocketVectorsArgs {
  pocketName: string;
  startDate: string;
  endDate: string;
  vectors?: string[];
  /** JSON list of benchmark keys, e.g. `["sp500"]`. */
  benchmarks?: string;
}

/** One definition for the single and the multi-portfolio hook: same keys, same cache. */
const pocketVectorsQuery = ({
  pocketName,
  startDate,
  endDate,
  vectors,
  benchmarks,
}: PocketVectorsArgs) => ({
  queryKey: ['pocket-vectors', pocketName, startDate, endDate, vectors, benchmarks],
  queryFn: () =>
    analyticsService.getPocketVectors({
      pocketName,
      startDate,
      endDate,
      interval: '1d',
      vectors: vectors ? JSON.stringify(vectors) : undefined,
      benchmarks,
    }),
  enabled: !!pocketName && !!startDate && !!endDate,
  staleTime: 1000 * 60 * 10, // 10 minutes - analytics data doesn't change often
  gcTime: 1000 * 60 * 30, // 30 minutes
});

export const usePocketVectors = (
  pocketName: string,
  startDate: string,
  endDate: string,
  vectors?: string[],
  benchmarks?: string
) => useQuery(pocketVectorsQuery({ pocketName, startDate, endDate, vectors, benchmarks }));

/** Vectors of several portfolios at once, in the order of `requests`. */
export const useManyPocketVectors = (requests: PocketVectorsArgs[]) =>
  useQueries({ queries: requests.map(pocketVectorsQuery) });

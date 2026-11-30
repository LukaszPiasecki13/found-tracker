import { useMemo } from 'react';

import type { PocketVectorsResponse } from '../types/api';
import {
  buildReturnSeries,
  buildRiskSeries,
  buildStackSeries,
  buildTimeSeries,
  buildValueVsDepositsSeries,
} from '../utils/chartData';

/** Chart series of one vectors response (a portfolio or the whole account). */
export const usePortfolioChartSeries = (
  vectors: PocketVectorsResponse | undefined,
  valueLabel: string
) => {
  const timeSeriesData = useMemo(() => buildTimeSeries(vectors), [vectors]);
  const returnPercentData = useMemo(() => buildReturnSeries(vectors), [vectors]);
  const riskData = useMemo(() => buildRiskSeries(vectors), [vectors]);
  const valueVsDepositsData = useMemo(
    () => buildValueVsDepositsSeries(vectors, valueLabel),
    [vectors, valueLabel]
  );
  const assetsData = useMemo(() => buildStackSeries(vectors?.date, vectors?.assets), [vectors]);
  const assetClassesData = useMemo(
    () => buildStackSeries(vectors?.date, vectors?.asset_classes),
    [vectors]
  );

  return {
    timeSeriesData,
    returnPercentData,
    riskData,
    valueVsDepositsData,
    assetsData,
    assetClassesData,
  };
};

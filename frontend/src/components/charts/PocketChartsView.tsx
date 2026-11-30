import React, { useMemo } from 'react';
import { Alert, Grid } from '@mui/material';

import { useCurrencySplit } from '../../hooks/useCurrencySplit';
import { usePocketVectors } from '../../hooks/usePocketVectors';
import { usePortfolioChartSeries } from '../../hooks/usePortfolioChartSeries';
import { usePositions } from '../../hooks/usePositions';
import { getErrorMessage } from '../../lib/errors';
import { BENCHMARKS } from '../../lib/chartSelection';
import { indexToPercent, mergeSeriesByDate } from '../../utils/chartData';
import type { DatedSeries } from '../../utils/chartData';
import { pieSlices } from '../../utils/portfolioSeries';
import type { Pocket } from '../../types/api';
import AreaChartCard from './AreaChartCard';
import LineChartCard from './LineChartCard';
import PieChartCard from './PieChartCard';
import {
  AssetClassesCard,
  CostBalanceCard,
  CurrencySplitCard,
  DrawdownCard,
  FreeCashCard,
  ProfitCard,
  ReturnCard,
  ValueVsDepositsCard,
  XirrCard,
} from './PortfolioChartCards';

interface PocketChartsViewProps {
  pocket: Pocket;
  /** Empty while the first operation date is still loading: no request, cards are loading. */
  startDate: string;
  endDate: string;
  benchmarks: string[];
}

const benchmarkKey = (benchmark: string) => `benchmark-${benchmark}`;

const PocketChartsView: React.FC<PocketChartsViewProps> = ({
  pocket,
  startDate,
  endDate,
  benchmarks,
}) => {
  const currency = pocket.base_currency.code;
  const benchmarksParam = benchmarks.length > 0 ? JSON.stringify(benchmarks) : undefined;

  const {
    data: vectors,
    isLoading: vectorsQueryLoading,
    error: vectorsError,
  } = usePocketVectors(pocket.name, startDate, endDate, undefined, benchmarksParam);
  const {
    data: positions,
    isLoading: positionsLoading,
    error: positionsError,
  } = usePositions(pocket.name);
  const currencySplit = useCurrencySplit(pocket.name);

  const loading = vectorsQueryLoading || startDate === '';
  const series = usePortfolioChartSeries(vectors, 'Wartość portfela');

  // Return line plus benchmark lines, aligned by date (dashed in the card).
  const returnChart = useMemo(() => {
    const benchmarkSeries: DatedSeries[] = [];
    const labels: Record<string, string> = {};
    const colors: string[] = [];
    Object.entries(vectors?.benchmarks ?? {}).forEach(([benchmark, values]) => {
      const key = benchmarkKey(benchmark);
      labels[key] = BENCHMARKS[benchmark]?.label ?? benchmark;
      colors.push(BENCHMARKS[benchmark]?.color ?? '#999');
      benchmarkSeries.push({ key, dates: vectors?.date ?? [], values: indexToPercent(values) });
    });
    if (benchmarkSeries.length === 0) {
      return { data: series.returnPercentData, keys: [], labels, colors };
    }
    const returnSeries: DatedSeries = {
      key: 'return_percent',
      dates: vectors?.date ?? [],
      values: indexToPercent(vectors?.twr_index_vector ?? []),
    };
    return {
      data: mergeSeriesByDate([returnSeries, ...benchmarkSeries]),
      keys: benchmarkSeries.map((s) => s.key),
      labels,
      colors,
    };
  }, [vectors, series.returnPercentData]);

  // Pie chart: current position values by ticker plus the cash balance
  const allocationData = useMemo(() => {
    if (!positions) return [];
    const valueByTicker: Record<string, number> = {};
    positions.forEach((p) => {
      const ticker = p.asset.ticker;
      valueByTicker[ticker] = (valueByTicker[ticker] ?? 0) + (p.market_value ?? 0);
    });
    const lastFreeCash = vectors?.free_cash_vector?.at(-1) ?? 0;
    return pieSlices(valueByTicker, lastFreeCash);
  }, [positions, vectors]);

  const currencyPie = useMemo(
    () =>
      (currencySplit.data?.items ?? []).map((item) => ({ name: item.currency, value: item.value })),
    [currencySplit.data]
  );

  const errorMessage = vectorsError
    ? `Błąd podczas ładowania danych analitycznych: ${getErrorMessage(vectorsError)}.`
    : null;
  const card = { loading, error: errorMessage, currency };

  return (
    <>
      {errorMessage && (
        <Alert severity="warning" sx={{ mb: 3 }}>
          {errorMessage}
        </Alert>
      )}

      <Grid container spacing={3}>
        <Grid size={{ xs: 12, md: 6 }}>
          <LineChartCard
            title="Wartość portfela"
            subtitle="Całkowita wartość portfela w czasie"
            data={series.timeSeriesData}
            dataKeys={['pocket_value']}
            labels={{ pocket_value: 'Wartość portfela' }}
            colors={['#1976d2']}
            loading={loading}
            error={errorMessage}
            currency={currency}
          />
        </Grid>
        <ProfitCard scope="pocket" {...card} data={series.timeSeriesData} />

        <Grid size={{ xs: 12, md: 6 }}>
          <LineChartCard
            title="Wpłaty netto"
            subtitle="Suma wpłat minus wypłaty"
            data={series.timeSeriesData}
            dataKeys={['net_deposits']}
            labels={{ net_deposits: 'Wpłaty netto' }}
            colors={['#ed6c02']}
            loading={loading}
            error={errorMessage}
            currency={currency}
          />
        </Grid>
        <CostBalanceCard {...card} data={series.timeSeriesData} />
        <FreeCashCard scope="pocket" {...card} data={series.timeSeriesData} />

        <Grid size={{ xs: 12, md: 6 }}>
          <PieChartCard
            title="Alokacja aktywów"
            subtitle="Bieżący podział portfela"
            data={allocationData}
            loading={positionsLoading}
            error={positionsError ? 'Błąd podczas ładowania pozycji' : null}
            currency={currency}
          />
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <AreaChartCard
            title="Aktywa — stos"
            subtitle="Wartość poszczególnych aktywów w czasie (w walucie portfela)"
            data={series.assetsData.data}
            dataKeys={series.assetsData.keys}
            loading={loading}
            error={
              errorMessage ??
              (series.assetsData.keys.length === 0 ? 'Brak danych o aktywach' : null)
            }
          />
        </Grid>
        <AssetClassesCard scope="pocket" {...card} data={series.assetClassesData} />

        {vectors?.dividend_income_vector && (
          <Grid size={{ xs: 12, md: 6 }}>
            <LineChartCard
              title="Dywidendy skumulowane"
              subtitle="Skumulowany dochód z dywidend"
              data={series.timeSeriesData}
              dataKeys={['dividend_income']}
              labels={{ dividend_income: 'Dywidendy' }}
              colors={['#7b1fa2']}
              loading={loading}
              error={errorMessage}
              currency={currency}
            />
          </Grid>
        )}

        <ReturnCard
          {...card}
          data={returnChart.data}
          extraKeys={returnChart.keys}
          extraLabels={returnChart.labels}
          extraColors={returnChart.colors}
        />
        <XirrCard {...card} data={series.riskData} />
        <DrawdownCard {...card} data={series.riskData} />
        <CurrencySplitCard
          data={currencyPie}
          loading={currencySplit.isLoading}
          error={currencySplit.error ? getErrorMessage(currencySplit.error) : null}
          currency={currencySplit.data?.currency ?? currency}
        />
        <ValueVsDepositsCard scope="pocket" {...card} data={series.valueVsDepositsData} />
      </Grid>
    </>
  );
};

export default PocketChartsView;

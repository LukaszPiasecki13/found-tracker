import React, { useMemo } from 'react';
import { Grid } from '@mui/material';

import { useManyPocketVectors } from '../../hooks/usePocketVectors';
import { BENCHMARKS } from '../../lib/chartSelection';
import { getErrorMessage } from '../../lib/errors';
import { firstPositiveDate, indexToPercent, mergeSeriesByDate } from '../../utils/chartData';
import type { DatedSeries } from '../../utils/chartData';
import { formatAxisPercent, formatDate } from '../../utils/formatMoney';
import type { Pocket } from '../../types/api';
import LineChartCard from './LineChartCard';
import { CHART_COLORS } from './chartTheme';

interface ComparisonChartsViewProps {
  /** In the order of the portfolio list, not of the selection. */
  pockets: Pocket[];
  colorById: ReadonlyMap<number, string>;
  /** Empty while the first operation date is still unknown: no request, cards are loading. */
  startDate: string;
  endDate: string;
  benchmarks: string[];
}

const POCKET_VECTORS = ['pocket_value_vector', 'profit_vector', 'twr_index_vector'];

// Chart data keys are ids, never user-chosen names: a portfolio called "date" or "sp500"
// would otherwise overwrite another column. Names are only legend labels.
const pocketKey = (pocket: Pocket) => `pocket-${pocket.id}`;
const benchmarkKey = (benchmark: string) => `benchmark-${benchmark}`;

const ComparisonChartsView: React.FC<ComparisonChartsViewProps> = ({
  pockets,
  colorById,
  startDate,
  endDate,
  benchmarks,
}) => {
  // Benchmarks are common to all portfolios: fetched with the first one only.
  const benchmarksParam = benchmarks.length > 0 ? JSON.stringify(benchmarks) : undefined;
  const results = useManyPocketVectors(
    pockets.map((pocket, i) => ({
      pocketName: pocket.name,
      startDate,
      endDate,
      vectors: i === 0 && benchmarksParam ? [...POCKET_VECTORS, 'benchmarks'] : POCKET_VECTORS,
      benchmarks: i === 0 ? benchmarksParam : undefined,
    }))
  );

  const isLoading = startDate === '' || results.some((result) => result.isLoading);
  const firstError = results.find((result) => result.error)?.error;
  const vectorsErrorMessage = firstError ? getErrorMessage(firstError) : null;

  const charts = useMemo(() => {
    const labels: Record<string, string> = {};
    const colors: string[] = [];
    const pocketKeys: string[] = [];
    const returnSeries: DatedSeries[] = [];
    const valueSeries: DatedSeries[] = [];
    const profitSeries: DatedSeries[] = [];
    const baseDates: string[] = [];
    // Value and profit are absolute amounts in each portfolio's own currency: when the
    // selection mixes currencies the legend says which is which (percent returns need none).
    const currencies = new Set(pockets.map((pocket) => pocket.base_currency.code));
    const amountLabels: Record<string, string> = {};

    pockets.forEach((pocket, i) => {
      const vectors = results[i]?.data;
      const key = pocketKey(pocket);
      labels[key] = pocket.name;
      amountLabels[key] =
        currencies.size > 1 ? `${pocket.name} (${pocket.base_currency.code})` : pocket.name;
      colors.push(colorById.get(pocket.id) ?? CHART_COLORS[0]);
      pocketKeys.push(key);
      const dates = vectors?.date ?? [];
      returnSeries.push({ key, dates, values: indexToPercent(vectors?.twr_index_vector ?? []) });
      valueSeries.push({ key, dates, values: vectors?.pocket_value_vector ?? [] });
      profitSeries.push({ key, dates, values: vectors?.profit_vector ?? [] });
      const baseDate = firstPositiveDate(vectors?.date, vectors?.pocket_value_vector);
      baseDates.push(
        `${pocket.name}: ${baseDate ? formatDate(baseDate) : 'brak wartości w zakresie'}`
      );
    });

    // Benchmark vectors are aligned with the first portfolio's dates.
    const benchmarkKeys: string[] = [];
    const benchmarkColors: string[] = [];
    const firstVectors = results[0]?.data;
    Object.entries(firstVectors?.benchmarks ?? {}).forEach(([benchmark, values]) => {
      const key = benchmarkKey(benchmark);
      labels[key] = BENCHMARKS[benchmark]?.label ?? benchmark;
      benchmarkKeys.push(key);
      benchmarkColors.push(BENCHMARKS[benchmark]?.color ?? '#999');
      returnSeries.push({ key, dates: firstVectors?.date ?? [], values: indexToPercent(values) });
    });

    return {
      labels,
      amountLabels,
      currency: currencies.size === 1 ? [...currencies][0] : undefined,
      pocketKeys,
      pocketColors: colors,
      benchmarkKeys,
      benchmarkColors,
      returnData: mergeSeriesByDate(returnSeries),
      valueData: mergeSeriesByDate(valueSeries),
      profitData: mergeSeriesByDate(profitSeries),
      baseDatesLabel: baseDates.join(' | '),
    };
  }, [pockets, results, colorById]);

  return (
    <Grid container spacing={3}>
      <Grid size={{ xs: 12 }}>
        <LineChartCard
          title="Zwrot względny (%)"
          subtitle={charts.baseDatesLabel}
          data={charts.returnData}
          dataKeys={[...charts.pocketKeys, ...charts.benchmarkKeys]}
          labels={charts.labels}
          colors={[...charts.pocketColors, ...charts.benchmarkColors]}
          dashedKeys={charts.benchmarkKeys}
          loading={isLoading}
          error={vectorsErrorMessage}
          height={350}
          percent
          yAxisFormatter={formatAxisPercent}
        />
      </Grid>

      <Grid size={{ xs: 12, md: 6 }}>
        <LineChartCard
          title="Wartość portfeli"
          subtitle={
            charts.currency
              ? 'Porównanie wartości bezwzględnych'
              : 'Porównanie wartości bezwzględnych, każdy portfel w swojej walucie'
          }
          data={charts.valueData}
          dataKeys={charts.pocketKeys}
          labels={charts.amountLabels}
          currency={charts.currency}
          colors={charts.pocketColors}
          loading={isLoading}
          error={vectorsErrorMessage}
        />
      </Grid>

      <Grid size={{ xs: 12, md: 6 }}>
        <LineChartCard
          title="Profit / Loss"
          subtitle={
            charts.currency
              ? 'Porównanie zysków'
              : 'Porównanie zysków, każdy portfel w swojej walucie'
          }
          data={charts.profitData}
          dataKeys={charts.pocketKeys}
          labels={charts.amountLabels}
          currency={charts.currency}
          colors={charts.pocketColors}
          loading={isLoading}
          error={vectorsErrorMessage}
          showReferenceLine
        />
      </Grid>
    </Grid>
  );
};

export default ComparisonChartsView;

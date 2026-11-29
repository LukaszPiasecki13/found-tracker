import React, { useEffect, useMemo, useState } from 'react';
import {
  Box,
  Typography,
  Grid,
  Checkbox,
  FormGroup,
  FormControlLabel,
  Paper,
  CircularProgress,
  Alert,
  Button,
} from '@mui/material';
import dayjs from 'dayjs';
import { useSearchParams } from 'react-router-dom';

import { usePockets } from '../hooks/usePockets';
import { useManyPocketVectors } from '../hooks/usePocketVectors';
import { getErrorMessage } from '../lib/errors';
import DateRangePicker from '../components/DateRangePicker';
import LineChartCard from '../components/charts/LineChartCard';
import { CHART_COLORS } from '../components/charts/chartTheme';
import { firstPositiveDate, indexToPercent, mergeSeriesByDate } from '../utils/chartData';
import type { DatedSeries } from '../utils/chartData';
import { formatAxisPercent, formatDate } from '../utils/formatMoney';
import type { Pocket } from '../types/api';

const MAX_POCKETS = 4;
const MAX_BENCHMARKS = 3;

// Benchmarks: muted grays and dashed lines, to tell them apart from portfolios.
const BENCHMARKS: Record<string, { label: string; color: string }> = {
  sp500: { label: 'S&P500', color: '#616161' },
  nasdaq: { label: 'Nasdaq-100', color: '#757575' },
  wig20: { label: 'WIG20', color: '#9e9e9e' },
};

const POCKET_VECTORS = ['pocket_value_vector', 'profit_vector', 'twr_index_vector'];

// Chart data keys are ids, never user-chosen names: a portfolio called "date" or "sp500"
// would otherwise overwrite another column. Names are only legend labels.
const pocketKey = (pocket: Pocket) => `pocket-${pocket.id}`;
const benchmarkKey = (benchmark: string) => `benchmark-${benchmark}`;

const DATE_PARAM = /^\d{4}-\d{2}-\d{2}$/;

/** A date taken from the URL, or `fallback` when it is not a real `YYYY-MM-DD` day. */
const dateParam = (value: string | null, fallback: string): string =>
  value !== null && DATE_PARAM.test(value) && dayjs(value).isValid() ? value : fallback;

const toggle = (list: string[], item: string, max: number): string[] => {
  if (list.includes(item)) return list.filter((value) => value !== item);
  return list.length >= max ? list : [...list, item];
};

const PocketComparisonPage: React.FC = () => {
  // The range, the portfolios and the benchmarks are mirrored in the URL (`from`, `to`, `p`,
  // `b`), so a reload or a shared link shows the same comparison. The state is local so a
  // checkbox answers at once; portfolios are keyed by name, which may hold any character,
  // hence one repeated `p` parameter per portfolio.
  const [searchParams, setSearchParams] = useSearchParams();
  const [startDate, setStartDate] = useState(() =>
    dateParam(searchParams.get('from'), dayjs().subtract(1, 'year').format('YYYY-MM-DD'))
  );
  const [endDate, setEndDate] = useState(() =>
    dateParam(searchParams.get('to'), dayjs().format('YYYY-MM-DD'))
  );
  const [selectedNames, setSelectedNames] = useState<string[]>(() => searchParams.getAll('p'));
  const [selectedBenchmarks, setSelectedBenchmarks] = useState<string[]>(() =>
    searchParams.getAll('b').filter((key) => key in BENCHMARKS)
  );

  useEffect(() => {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set('from', startDate);
        next.set('to', endDate);
        next.delete('p');
        selectedNames.forEach((name) => next.append('p', name));
        next.delete('b');
        selectedBenchmarks.forEach((key) => next.append('b', key));
        return next;
      },
      { replace: true }
    );
  }, [startDate, endDate, selectedNames, selectedBenchmarks, setSearchParams]);

  const { data: pockets, isLoading: pocketsLoading, error: pocketsError, refetch } = usePockets();

  // A link or a reload may name portfolios that no longer exist (or were renamed).
  useEffect(() => {
    if (!pockets) return;
    const known = new Set(pockets.map((pocket) => pocket.name));
    setSelectedNames((previous) =>
      previous.every((name) => known.has(name))
        ? previous
        : previous.filter((name) => known.has(name))
    );
  }, [pockets]);

  // A portfolio keeps one color: the same on its checkbox and on every chart line.
  const colorByName = useMemo(
    () =>
      new Map(
        (pockets ?? []).map((pocket, i) => [pocket.name, CHART_COLORS[i % CHART_COLORS.length]])
      ),
    [pockets]
  );
  const selectedPockets = useMemo(
    () => (pockets ?? []).filter((pocket) => selectedNames.includes(pocket.name)),
    [pockets, selectedNames]
  );

  // Benchmarks are common to all portfolios: fetched with the first one only.
  const benchmarksParam =
    selectedBenchmarks.length > 0 ? JSON.stringify(selectedBenchmarks) : undefined;
  const results = useManyPocketVectors(
    selectedPockets.map((pocket, i) => ({
      pocketName: pocket.name,
      startDate,
      endDate,
      vectors: i === 0 && benchmarksParam ? [...POCKET_VECTORS, 'benchmarks'] : POCKET_VECTORS,
      benchmarks: i === 0 ? benchmarksParam : undefined,
    }))
  );

  const isAnyLoading = results.some((result) => result.isLoading);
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
    const currencies = new Set(selectedPockets.map((pocket) => pocket.base_currency.code));
    const amountLabels: Record<string, string> = {};

    selectedPockets.forEach((pocket, i) => {
      const vectors = results[i]?.data;
      const key = pocketKey(pocket);
      labels[key] = pocket.name;
      amountLabels[key] =
        currencies.size > 1 ? `${pocket.name} (${pocket.base_currency.code})` : pocket.name;
      colors.push(colorByName.get(pocket.name) ?? CHART_COLORS[0]);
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
  }, [selectedPockets, results, colorByName]);

  if (pocketsLoading) {
    return (
      <Box display="flex" justifyContent="center" py={4}>
        <CircularProgress />
      </Box>
    );
  }

  if (pocketsError) {
    return (
      <Box
        display="flex"
        flexDirection="column"
        justifyContent="center"
        alignItems="center"
        minHeight="60vh"
        gap={2}
      >
        <Typography variant="h5" color="error">
          Błąd podczas ładowania portfeli: {getErrorMessage(pocketsError)}
        </Typography>
        <Button variant="contained" onClick={() => void refetch()}>
          Spróbuj ponownie
        </Button>
      </Box>
    );
  }

  return (
    <Box>
      <Typography variant="h4" component="h1" gutterBottom>
        Porównaj portfele
      </Typography>

      <Box mb={3}>
        <DateRangePicker
          startDate={startDate}
          endDate={endDate}
          onDateChange={(start, end) => {
            setStartDate(start);
            setEndDate(end);
          }}
        />
      </Box>

      <Paper sx={{ p: 2, mb: 3 }}>
        <Typography variant="subtitle2" gutterBottom>
          Wybierz portfele (max {MAX_POCKETS}):
        </Typography>
        <FormGroup row>
          {pockets?.map((pocket) => {
            const color = colorByName.get(pocket.name);
            const isSelected = selectedNames.includes(pocket.name);
            return (
              <FormControlLabel
                key={pocket.id}
                control={
                  <Checkbox
                    checked={isSelected}
                    onChange={() =>
                      setSelectedNames((prev) => toggle(prev, pocket.name, MAX_POCKETS))
                    }
                    disabled={!isSelected && selectedNames.length >= MAX_POCKETS}
                    sx={{ color, '&.Mui-checked': { color } }}
                  />
                }
                label={pocket.name}
              />
            );
          })}
        </FormGroup>
      </Paper>

      <Paper sx={{ p: 2, mb: 3 }}>
        <Typography variant="subtitle2" gutterBottom>
          Wybierz benchmarki (max {MAX_BENCHMARKS}):
        </Typography>
        <FormGroup row>
          {Object.entries(BENCHMARKS).map(([key, { label }]) => {
            const isSelected = selectedBenchmarks.includes(key);
            return (
              <FormControlLabel
                key={key}
                control={
                  <Checkbox
                    checked={isSelected}
                    onChange={() =>
                      setSelectedBenchmarks((prev) => toggle(prev, key, MAX_BENCHMARKS))
                    }
                    disabled={!isSelected && selectedBenchmarks.length >= MAX_BENCHMARKS}
                  />
                }
                label={label}
              />
            );
          })}
        </FormGroup>
      </Paper>

      {selectedPockets.length === 0 ? (
        <Alert severity="info">
          Wybierz co najmniej 1 portfel, aby zobaczyć wykresy. Wybierz 2 lub więcej, aby porównać.
        </Alert>
      ) : (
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
              loading={isAnyLoading}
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
              loading={isAnyLoading}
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
              loading={isAnyLoading}
              error={vectorsErrorMessage}
              showReferenceLine
            />
          </Grid>
        </Grid>
      )}
    </Box>
  );
};

export default PocketComparisonPage;

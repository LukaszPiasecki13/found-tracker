import React, { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Typography, Grid, Button, CircularProgress, Alert } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import dayjs from 'dayjs';

import { usePocketByName } from '../hooks/usePockets';
import { usePositions } from '../hooks/usePositions';
import { usePocketVectors } from '../hooks/usePocketVectors';
import { useCurrencySplit } from '../hooks/useCurrencySplit';
import { useOperations } from '../hooks/useOperations';
import { usePocketNameParam } from '../hooks/usePocketNameParam';
import { getErrorMessage } from '../lib/errors';
import { pocketPath } from '../lib/routes';
import DateRangePicker from '../components/DateRangePicker';
import LineChartCard from '../components/charts/LineChartCard';
import AreaChartCard from '../components/charts/AreaChartCard';
import PieChartCard from '../components/charts/PieChartCard';
import PocketNotFound from '../components/PocketNotFound';
import { pieSlices } from '../utils/portfolioSeries';
import {
  buildReturnSeries,
  buildRiskSeries,
  buildStackSeries,
  buildTimeSeries,
  buildValueVsDepositsSeries,
} from '../utils/chartData';
import { formatAxisPercent } from '../utils/formatMoney';

const DATE_FORMAT = 'YYYY-MM-DD';

const PocketChartsPage: React.FC = () => {
  const pocketName = usePocketNameParam();
  const navigate = useNavigate();

  // The default start is the first operation; until operations load there is no default,
  // so no request goes out for a range that is replaced a moment later.
  const { data: operations, isLoading: operationsLoading } = useOperations(pocketName);
  const firstOperationDate = useMemo(() => {
    if (operationsLoading) return '';
    if (!operations || operations.length === 0) {
      return dayjs().subtract(1, 'year').format(DATE_FORMAT);
    }
    const earliest = operations.reduce((min, op) =>
      dayjs(op.operation_date).isBefore(dayjs(min.operation_date)) ? op : min
    );
    return dayjs(earliest.operation_date).format(DATE_FORMAT);
  }, [operations, operationsLoading]);

  // null until the user picks a start date
  const [userStartDate, setUserStartDate] = useState<string | null>(null);
  const startDate = userStartDate ?? firstOperationDate;
  const [endDate, setEndDate] = useState(dayjs().format(DATE_FORMAT));

  const {
    data: pocket,
    isLoading: pocketLoading,
    error: pocketError,
  } = usePocketByName(pocketName);
  const {
    data: positions,
    isLoading: positionsLoading,
    error: positionsError,
  } = usePositions(pocketName);
  const {
    data: vectors,
    isLoading: vectorsQueryLoading,
    error: vectorsError,
  } = usePocketVectors(pocketName, startDate, endDate);
  const vectorsLoading = vectorsQueryLoading || (startDate === '' && operationsLoading);

  const timeSeriesData = useMemo(() => buildTimeSeries(vectors), [vectors]);
  const returnPercentData = useMemo(() => buildReturnSeries(vectors), [vectors]);
  const riskData = useMemo(() => buildRiskSeries(vectors), [vectors]);
  const comparisonData = useMemo(
    () => buildValueVsDepositsSeries(vectors, 'Wartość portfela'),
    [vectors]
  );
  const assetsData = useMemo(() => buildStackSeries(vectors?.date, vectors?.assets), [vectors]);
  const assetClassesData = useMemo(
    () => buildStackSeries(vectors?.date, vectors?.asset_classes),
    [vectors]
  );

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

  const currencySplit = useCurrencySplit(pocketName);
  const currencyPie = useMemo(
    () =>
      (currencySplit.data?.items ?? []).map((item) => ({ name: item.currency, value: item.value })),
    [currencySplit.data]
  );

  const handleDateChange = (start: string, end: string) => {
    setUserStartDate(start);
    setEndDate(end);
  };

  if (pocketLoading) {
    return (
      <Box display="flex" justifyContent="center" alignItems="center" minHeight="60vh">
        <CircularProgress />
      </Box>
    );
  }

  if (pocketError || !pocket) {
    return <PocketNotFound name={pocketName} />;
  }

  const currency = pocket.base_currency.code;
  const errorMessage = vectorsError
    ? `Błąd podczas ładowania danych analitycznych: ${getErrorMessage(vectorsError)}.`
    : null;

  return (
    <Box>
      {/* Header */}
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
        <Box display="flex" alignItems="center" gap={2}>
          <Button startIcon={<ArrowBackIcon />} onClick={() => navigate(pocketPath(pocket.name))}>
            Powrót
          </Button>
          <Typography variant="h4" component="h1">
            Wykresy — {pocket.name}
          </Typography>
        </Box>
      </Box>

      <Box mb={3}>
        <DateRangePicker startDate={startDate} endDate={endDate} onDateChange={handleDateChange} />
      </Box>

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
            data={timeSeriesData}
            dataKeys={['pocket_value']}
            labels={{ pocket_value: 'Wartość portfela' }}
            colors={['#1976d2']}
            loading={vectorsLoading}
            error={errorMessage}
            currency={currency}
          />
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <LineChartCard
            title="Zysk / Strata"
            subtitle="Profit/loss w czasie"
            data={timeSeriesData}
            dataKeys={['profit']}
            labels={{ profit: 'Zysk / Strata' }}
            colors={['#2e7d32']}
            loading={vectorsLoading}
            error={errorMessage}
            showReferenceLine
            currency={currency}
          />
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <LineChartCard
            title="Wpłaty netto"
            subtitle="Suma wpłat minus wypłaty"
            data={timeSeriesData}
            dataKeys={['net_deposits']}
            labels={{ net_deposits: 'Wpłaty netto' }}
            colors={['#ed6c02']}
            loading={vectorsLoading}
            error={errorMessage}
            currency={currency}
          />
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <LineChartCard
            title="Saldo kosztów transakcji"
            subtitle="Koszty nabycia pomniejszone o wpływy ze sprzedaży i opłaty"
            data={timeSeriesData}
            dataKeys={['transaction_cost']}
            labels={{ transaction_cost: 'Saldo kosztów' }}
            colors={['#d32f2f']}
            loading={vectorsLoading}
            error={errorMessage}
            currency={currency}
          />
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <LineChartCard
            title="Wolna gotówka"
            subtitle="Dostępne środki pieniężne"
            data={timeSeriesData}
            dataKeys={['free_cash']}
            labels={{ free_cash: 'Wolna gotówka' }}
            colors={['#0288d1']}
            loading={vectorsLoading}
            error={errorMessage}
            currency={currency}
          />
        </Grid>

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
            data={assetsData.data}
            dataKeys={assetsData.keys}
            loading={vectorsLoading}
            error={errorMessage ?? (assetsData.keys.length === 0 ? 'Brak danych o aktywach' : null)}
          />
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <AreaChartCard
            title="Klasy aktywów — stos"
            subtitle="Wartość klas aktywów w czasie (w walucie portfela)"
            data={assetClassesData.data}
            dataKeys={assetClassesData.keys}
            loading={vectorsLoading}
            error={
              errorMessage ??
              (assetClassesData.keys.length === 0 ? 'Brak danych o klasach aktywów' : null)
            }
          />
        </Grid>

        {vectors?.dividend_income_vector && (
          <Grid size={{ xs: 12, md: 6 }}>
            <LineChartCard
              title="Dywidendy skumulowane"
              subtitle="Skumulowany dochód z dywidend"
              data={timeSeriesData}
              dataKeys={['dividend_income']}
              labels={{ dividend_income: 'Dywidendy' }}
              colors={['#7b1fa2']}
              loading={vectorsLoading}
              error={errorMessage}
              currency={currency}
            />
          </Grid>
        )}

        <Grid size={{ xs: 12, md: 6 }}>
          <LineChartCard
            title="Zwrot (%)"
            subtitle="Skumulowany zwrot ważony czasem (TWR) od początku zakresu: nie zależy od momentu wpłat"
            data={returnPercentData}
            dataKeys={['return_percent']}
            labels={{ return_percent: 'Zwrot' }}
            colors={['#00838f']}
            loading={vectorsLoading}
            error={errorMessage}
            percent
            yAxisFormatter={formatAxisPercent}
            showReferenceLine
          />
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <LineChartCard
            title="XIRR (%)"
            subtitle="Rzeczywista roczna stopa zwrotu; pokazywana od trzech miesięcy po pierwszej wpłacie"
            data={riskData}
            dataKeys={['xirr']}
            labels={{ xirr: 'XIRR' }}
            colors={['#6a1b9a']}
            loading={vectorsLoading}
            error={errorMessage}
            percent
            yAxisFormatter={formatAxisPercent}
            showReferenceLine
          />
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <LineChartCard
            title="Drawdown (%)"
            subtitle="Spadek od szczytu zwrotu skumulowanego (wpłaty go nie zmieniają)"
            data={riskData}
            dataKeys={['drawdown']}
            labels={{ drawdown: 'Drawdown' }}
            colors={['#c62828']}
            loading={vectorsLoading}
            error={errorMessage}
            percent
            yAxisFormatter={formatAxisPercent}
          />
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <PieChartCard
            title="Podział na waluty"
            subtitle={`Bieżąca wartość wg waluty waloru, w ${currencySplit.data?.currency ?? currency}`}
            data={currencyPie}
            loading={currencySplit.isLoading}
            error={currencySplit.error ? getErrorMessage(currencySplit.error) : null}
            currency={currencySplit.data?.currency ?? currency}
          />
        </Grid>

        <Grid size={{ xs: 12 }}>
          <LineChartCard
            title="Wartość portfela vs Wpłaty netto"
            subtitle="Porównanie wartości portfela z sumą wpłat"
            data={comparisonData}
            dataKeys={['Wartość portfela', 'Wpłaty netto']}
            colors={['#1976d2', '#ed6c02']}
            loading={vectorsLoading}
            error={errorMessage}
            height={350}
            currency={currency}
          />
        </Grid>
      </Grid>
    </Box>
  );
};

export default PocketChartsPage;

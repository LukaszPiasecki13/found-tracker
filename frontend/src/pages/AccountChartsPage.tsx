import React, { useMemo, useState } from 'react';
import { Box, Typography, Grid, Alert } from '@mui/material';
import dayjs from 'dayjs';

import { useAccountVectors } from '../hooks/useAccountVectors';
import { useCurrencySplit } from '../hooks/useCurrencySplit';
import { getErrorMessage } from '../lib/errors';
import DateRangePicker from '../components/DateRangePicker';
import { INVESTMENT_START } from '../lib/constants';
import LineChartCard from '../components/charts/LineChartCard';
import AreaChartCard from '../components/charts/AreaChartCard';
import PieChartCard from '../components/charts/PieChartCard';
import {
  buildReturnSeries,
  buildRiskSeries,
  buildStackSeries,
  buildTimeSeries,
  buildValueVsDepositsSeries,
} from '../utils/chartData';
import { formatAxisPercent } from '../utils/formatMoney';

// The account's charts: every portfolio summed in the user's base currency (DEC-01).
// There is no allocation pie here: positions are per portfolio, and the per-ticker
// vector is left out because tickers can differ between portfolios (DEC-05).
const AccountChartsPage: React.FC = () => {
  const [startDate, setStartDate] = useState(INVESTMENT_START);
  const [endDate, setEndDate] = useState(dayjs().format('YYYY-MM-DD'));

  const { data: vectors, isLoading, error } = useAccountVectors(startDate, endDate);

  const timeSeriesData = useMemo(() => buildTimeSeries(vectors), [vectors]);
  const returnPercentData = useMemo(() => buildReturnSeries(vectors), [vectors]);
  const riskData = useMemo(() => buildRiskSeries(vectors), [vectors]);
  const comparisonData = useMemo(
    () => buildValueVsDepositsSeries(vectors, 'Wartość konta'),
    [vectors]
  );
  const assetClassesData = useMemo(
    () => buildStackSeries(vectors?.date, vectors?.asset_classes),
    [vectors]
  );

  const currencySplit = useCurrencySplit();
  const currencyPie = useMemo(
    () =>
      (currencySplit.data?.items ?? []).map((item) => ({ name: item.currency, value: item.value })),
    [currencySplit.data]
  );

  const hasNoOperations = !isLoading && !error && vectors !== undefined && !vectors.date;
  const errorMessage = error
    ? `Błąd podczas ładowania danych analitycznych: ${getErrorMessage(error)}.`
    : null;

  const handleDateChange = (start: string, end: string) => {
    setStartDate(start);
    setEndDate(end);
  };

  return (
    <Box>
      <Box display="flex" alignItems="center" gap={2} mb={2}>
        <Typography variant="h4" component="h1">
          Wykresy — całe konto
        </Typography>
      </Box>

      <Box mb={3}>
        <DateRangePicker startDate={startDate} endDate={endDate} onDateChange={handleDateChange} />
      </Box>

      {errorMessage && (
        <Alert severity="warning" sx={{ mb: 3 }}>
          {errorMessage}
        </Alert>
      )}

      {hasNoOperations && (
        <Alert severity="info" sx={{ mb: 3 }}>
          Na koncie nie ma jeszcze operacji.
        </Alert>
      )}

      <Grid container spacing={3}>
        <Grid size={{ xs: 12 }}>
          <LineChartCard
            title="Wartość konta i wpłaty netto"
            subtitle="Łączna wartość wszystkich portfeli i suma wpłat minus wypłaty"
            data={comparisonData}
            dataKeys={['Wartość konta', 'Wpłaty netto']}
            colors={['#1976d2', '#ed6c02']}
            loading={isLoading}
            error={errorMessage}
            height={350}
          />
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <LineChartCard
            title="Zysk / Strata"
            subtitle="Profit/loss całego konta w czasie"
            data={timeSeriesData}
            dataKeys={['profit']}
            labels={{ profit: 'Zysk / Strata' }}
            colors={['#2e7d32']}
            loading={isLoading}
            error={errorMessage}
            showReferenceLine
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
            loading={isLoading}
            error={errorMessage}
          />
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <LineChartCard
            title="Wolna gotówka"
            subtitle="Dostępne środki pieniężne wszystkich portfeli"
            data={timeSeriesData}
            dataKeys={['free_cash']}
            labels={{ free_cash: 'Wolna gotówka' }}
            colors={['#0288d1']}
            loading={isLoading}
            error={errorMessage}
          />
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <LineChartCard
            title="Zwrot (%)"
            subtitle="Skumulowany zwrot ważony czasem (TWR) od początku zakresu: nie zależy od momentu wpłat"
            data={returnPercentData}
            dataKeys={['return_percent']}
            labels={{ return_percent: 'Zwrot' }}
            colors={['#00838f']}
            loading={isLoading}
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
            loading={isLoading}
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
            loading={isLoading}
            error={errorMessage}
            percent
            yAxisFormatter={formatAxisPercent}
          />
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <PieChartCard
            title="Podział na waluty"
            subtitle={`Bieżąca wartość wg waluty waloru, w ${currencySplit.data?.currency ?? 'walucie konta'}`}
            data={currencyPie}
            loading={currencySplit.isLoading}
            error={currencySplit.error ? getErrorMessage(currencySplit.error) : null}
            currency={currencySplit.data?.currency}
          />
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <AreaChartCard
            title="Klasy aktywów — stos"
            subtitle="Wartość klas aktywów wszystkich portfeli w czasie"
            data={assetClassesData.data}
            dataKeys={assetClassesData.keys}
            loading={isLoading}
            error={
              errorMessage ??
              (assetClassesData.keys.length === 0 ? 'Brak danych o klasach aktywów' : null)
            }
          />
        </Grid>
      </Grid>
    </Box>
  );
};

export default AccountChartsPage;

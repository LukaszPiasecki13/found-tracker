import React, { useMemo } from 'react';
import { Alert, Grid } from '@mui/material';

import { useAccountVectors } from '../../hooks/useAccountVectors';
import { useCurrencySplit } from '../../hooks/useCurrencySplit';
import { usePortfolioChartSeries } from '../../hooks/usePortfolioChartSeries';
import { getErrorMessage } from '../../lib/errors';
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

interface AccountChartsViewProps {
  startDate: string;
  endDate: string;
}

// The account's charts: every portfolio summed in the user's base currency. There is no
// allocation pie here: positions are per portfolio, and the per-ticker vector is left out
// because tickers can differ between portfolios.
const AccountChartsView: React.FC<AccountChartsViewProps> = ({ startDate, endDate }) => {
  const { data: vectors, isLoading, error } = useAccountVectors(startDate, endDate);
  const series = usePortfolioChartSeries(vectors, 'Wartość konta');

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
  const card = { loading: isLoading, error: errorMessage };

  return (
    <>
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
        <ValueVsDepositsCard scope="account" {...card} data={series.valueVsDepositsData} />
        <ProfitCard scope="account" {...card} data={series.timeSeriesData} />
        <CostBalanceCard {...card} data={series.timeSeriesData} />
        <FreeCashCard scope="account" {...card} data={series.timeSeriesData} />
        <ReturnCard {...card} data={series.returnPercentData} />
        <XirrCard {...card} data={series.riskData} />
        <DrawdownCard {...card} data={series.riskData} />
        <CurrencySplitCard
          data={currencyPie}
          loading={currencySplit.isLoading}
          error={currencySplit.error ? getErrorMessage(currencySplit.error) : null}
          currency={currencySplit.data?.currency}
        />
        <AssetClassesCard scope="account" {...card} data={series.assetClassesData} />
      </Grid>
    </>
  );
};

export default AccountChartsView;

import React, { useMemo } from 'react';
import {
  Alert,
  Box,
  CircularProgress,
  Grid,
  Paper,
  Skeleton,
  Tooltip,
  Typography,
} from '@mui/material';

import AggregatePositionsTable from '../components/AggregatePositionsTable';
import AggregateOverviewCharts from '../components/charts/AggregateOverviewCharts';
import { useAccountPositions } from '../hooks/useAccountPositions';
import { useAccountVectors } from '../hooks/useAccountVectors';
import { useChartRange } from '../hooks/useChartRange';
import { usePockets } from '../hooks/usePockets';
import { getErrorMessage } from '../lib/errors';
import { indexToPercent } from '../utils/chartData';
import { formatMoney, formatPlainPercent } from '../utils/formatMoney';

// Only what the cards and charts read.
const ACCOUNT_VECTORS = [
  'pocket_value_vector',
  'net_deposits_vector',
  'profit_vector',
  'twr_index_vector',
  'drawdown_vector',
  'xirr_vector',
];

const lastValue = (values: ReadonlyArray<number | null> | undefined): number | null => {
  for (let index = (values?.length ?? 0) - 1; index >= 0; index -= 1) {
    const value = values?.[index];
    if (value != null) return value;
  }
  return null;
};

const SummaryCard: React.FC<{ label: string; children: React.ReactNode }> = ({
  label,
  children,
}) => (
  <Grid size={{ xs: 12, md: 3 }}>
    <Paper sx={{ p: 2 }}>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      {children}
    </Paper>
  </Grid>
);

/** All the user's portfolios at once: summary, merged positions and charts. Read only. */
const AggregatePortfolioPage: React.FC = () => {
  const { data: account, isLoading, error } = useAccountPositions();
  const { data: pockets, isLoading: pocketsLoading } = usePockets();

  // The range follows the earliest operation of all portfolios; until they are loaded it
  // is empty, and so is the request.
  const { startDate, endDate } = useChartRange((pockets ?? []).map((pocket) => pocket.id));
  const rangeReady = !pocketsLoading && pockets !== undefined && startDate !== '';
  const {
    data: vectors,
    isLoading: vectorsQueryLoading,
    error: vectorsError,
  } = useAccountVectors(rangeReady ? startDate : '', rangeReady ? endDate : '', ACCOUNT_VECTORS);

  const twr = useMemo(() => {
    const percent = lastValue(indexToPercent(vectors?.twr_index_vector ?? []));
    return percent;
  }, [vectors]);
  const xirr = lastValue(vectors?.xirr_vector);

  if (isLoading) {
    return (
      <Box display="flex" justifyContent="center" alignItems="center" minHeight="60vh">
        <CircularProgress />
      </Box>
    );
  }

  if (error || !account) {
    return (
      <Box>
        <Typography variant="h4" component="h1" gutterBottom>
          Wszystkie portfele
        </Typography>
        <Alert severity="error">{error ? getErrorMessage(error) : 'Brak danych konta.'}</Alert>
      </Box>
    );
  }

  const money = (value: number) => formatMoney(value, account.currency);
  const vectorsLoading = !rangeReady || vectorsQueryLoading;
  const profitColor = account.total_profit_loss >= 0 ? 'success.main' : 'error.main';
  const hasNoOperations = pockets !== undefined && pockets.length === 0;

  return (
    <Box>
      <Box mb={3}>
        <Typography variant="h4" component="h1" gutterBottom>
          Wszystkie portfele
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Widok zbiorczy tylko do odczytu, w walucie konta ({account.currency}). Zmiany robisz w
          widoku konkretnego portfela.
        </Typography>
      </Box>

      {hasNoOperations && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Na koncie nie ma jeszcze portfeli ani operacji.
        </Alert>
      )}

      <Grid container spacing={2} sx={{ mb: 4 }}>
        <SummaryCard label="Wartość całkowita">
          <Typography variant="h5" fontWeight="bold">
            {money(account.total_value)}
          </Typography>
        </SummaryCard>
        <SummaryCard label="Wartość pozycji">
          <Typography variant="h5" fontWeight="bold">
            {money(account.positions_value)}
          </Typography>
        </SummaryCard>
        <SummaryCard label="Saldo gotówkowe">
          <Typography variant="h5" fontWeight="bold">
            {money(account.cash_balance)}
          </Typography>
        </SummaryCard>
        <SummaryCard label="Zysk/Strata">
          <Tooltip title="Suma liczona bieżącym kursem walut; wykresy używają kursu z dnia, więc wartości mogą się nieznacznie różnić.">
            <Typography variant="h5" fontWeight="bold" color={profitColor}>
              {money(account.total_profit_loss)}
            </Typography>
          </Tooltip>
          {vectorsLoading ? (
            <Skeleton width={140} />
          ) : (
            <>
              <Tooltip title="Zwrot ważony czasem z wartości i wpłat wszystkich portfeli">
                <Typography variant="caption" color="text.secondary" display="block">
                  Zwrot (TWR): {formatPlainPercent(twr)}
                </Typography>
              </Tooltip>
              <Typography variant="caption" color="text.secondary" display="block">
                XIRR: {formatPlainPercent(xirr)}
              </Typography>
            </>
          )}
          <Tooltip title="Zysk ze sprzedanych walorów; koszt liczony metodą FIFO w każdym portfelu">
            <Typography variant="caption" color="text.secondary" display="block">
              Zrealizowany: {money(account.realized_profit)}
            </Typography>
          </Tooltip>
        </SummaryCard>
      </Grid>

      <Box>
        <Typography variant="h6" gutterBottom>
          Pozycje
        </Typography>
        <AggregatePositionsTable positions={account.positions} currencyCode={account.currency} />
      </Box>

      <Box mt={4}>
        <AggregateOverviewCharts
          account={account}
          vectors={vectors}
          vectorsLoading={vectorsLoading}
          vectorsError={vectorsError}
        />
      </Box>
    </Box>
  );
};

export default AggregatePortfolioPage;

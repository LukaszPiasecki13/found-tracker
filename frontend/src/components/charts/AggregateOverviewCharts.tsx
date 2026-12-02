import React, { useMemo, useState } from 'react';
import { Alert, Box, Grid, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';

import { usePortfolioChartSeries } from '../../hooks/usePortfolioChartSeries';
import { getErrorMessage } from '../../lib/errors';
import { allocationByAssetClass, allocationByTicker } from '../../utils/portfolioSeries';
import type { AccountPositionsResponse, PocketVectorsResponse } from '../../types/api';
import PieChartCard from './PieChartCard';
import { DrawdownCard, ProfitCard, ValueVsDepositsCard } from './PortfolioChartCards';

type StructureSplit = 'ticker' | 'assetClass';

const SPLIT_LABELS: Record<StructureSplit, string> = {
  ticker: 'Walor',
  assetClass: 'Klasa aktywów',
};

interface AggregateOverviewChartsProps {
  account: AccountPositionsResponse;
  vectors: PocketVectorsResponse | undefined;
  /** True until the vectors can be shown: the range or the request is not ready. */
  vectorsLoading: boolean;
  vectorsError: unknown;
}

/** The charts under the all-portfolios table: structure of the account and its history. */
const AggregateOverviewCharts: React.FC<AggregateOverviewChartsProps> = ({
  account,
  vectors,
  vectorsLoading,
  vectorsError,
}) => {
  const [split, setSplit] = useState<StructureSplit>('ticker');
  const series = usePortfolioChartSeries(vectors, 'Wartość konta');

  const structure = useMemo(
    () =>
      split === 'ticker'
        ? allocationByTicker(account.positions, account.cash_balance)
        : allocationByAssetClass(account.positions, account.cash_balance),
    [account, split]
  );

  const vectorsMessage = vectorsError ? getErrorMessage(vectorsError) : null;
  const card = { loading: vectorsLoading, error: vectorsMessage, currency: account.currency };

  return (
    <Box component="section" aria-labelledby="aggregate-charts-heading">
      <Typography variant="h6" component="h2" id="aggregate-charts-heading" gutterBottom>
        Wykresy
      </Typography>

      {vectorsMessage && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {`Błąd podczas ładowania danych analitycznych: ${vectorsMessage}.`}
        </Alert>
      )}

      <Grid container spacing={3}>
        <Grid size={{ xs: 12, md: 6 }} sx={{ position: 'relative' }}>
          <PieChartCard
            title="Struktura inwestycji"
            subtitle={`Bieżący podział wg: ${SPLIT_LABELS[split].toLowerCase()}`}
            data={structure}
            error={structure.length === 0 ? 'Brak pozycji' : null}
            currency={account.currency}
          />
          <ToggleButtonGroup
            exclusive
            size="small"
            value={split}
            aria-label="Podział struktury inwestycji"
            onChange={(_event, next: StructureSplit | null) => next && setSplit(next)}
            sx={{ position: 'absolute', top: 12, right: 12, zIndex: 1 }}
          >
            {(Object.keys(SPLIT_LABELS) as StructureSplit[]).map((key) => (
              <ToggleButton key={key} value={key}>
                {SPLIT_LABELS[key]}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        </Grid>
        <ProfitCard scope="account" {...card} data={series.timeSeriesData} />
        <ValueVsDepositsCard scope="account" compact {...card} data={series.valueVsDepositsData} />
        <DrawdownCard {...card} data={series.riskData} />
      </Grid>
    </Box>
  );
};

export default AggregateOverviewCharts;

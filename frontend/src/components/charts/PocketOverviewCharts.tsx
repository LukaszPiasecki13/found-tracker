import React, { useMemo, useState } from 'react';
import { Alert, Box, Grid, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';

import { useChartRange } from '../../hooks/useChartRange';
import { usePocketVectors } from '../../hooks/usePocketVectors';
import { usePortfolioChartSeries } from '../../hooks/usePortfolioChartSeries';
import { usePositions } from '../../hooks/usePositions';
import { getErrorMessage } from '../../lib/errors';
import { allocationByAssetClass, allocationByTicker } from '../../utils/portfolioSeries';
import type { Pocket } from '../../types/api';
import PieChartCard from './PieChartCard';
import { DrawdownCard, ProfitCard, ValueVsDepositsCard } from './PortfolioChartCards';

type StructureSplit = 'ticker' | 'assetClass';

const SPLIT_LABELS: Record<StructureSplit, string> = {
  ticker: 'Walor',
  assetClass: 'Klasa aktywów',
};

/** Only what the four cards read: `buildRiskSeries` needs the TWR index, the rest its own vector. */
const OVERVIEW_VECTORS = [
  'pocket_value_vector',
  'net_deposits_vector',
  'profit_vector',
  'twr_index_vector',
  'drawdown_vector',
];

interface PocketOverviewChartsProps {
  pocket: Pocket;
}

/** The charts under the positions table of a portfolio: structure, profit, value, drawdown. */
const PocketOverviewCharts: React.FC<PocketOverviewChartsProps> = ({ pocket }) => {
  const currency = pocket.base_currency.code;
  const [split, setSplit] = useState<StructureSplit>('ticker');

  const { startDate, endDate } = useChartRange([pocket.id]);
  const {
    data: vectors,
    isLoading: vectorsQueryLoading,
    error: vectorsError,
  } = usePocketVectors(pocket.name, startDate, endDate, OVERVIEW_VECTORS);
  const {
    data: positions,
    isLoading: positionsLoading,
    error: positionsError,
  } = usePositions(pocket.name);

  // An empty start date means the first operation is not known yet: no request, cards loading.
  const loading = vectorsQueryLoading || startDate === '';
  const series = usePortfolioChartSeries(vectors, 'Wartość portfela');

  const cash = Number(pocket.cash_balance) || 0;
  const structure = useMemo(() => {
    if (!positions) return [];
    return split === 'ticker'
      ? allocationByTicker(positions, cash)
      : allocationByAssetClass(positions, cash);
  }, [positions, cash, split]);

  const vectorsMessage = vectorsError ? getErrorMessage(vectorsError) : null;
  const structureError = positionsError
    ? 'Błąd podczas ładowania pozycji'
    : structure.length === 0
      ? 'Brak pozycji'
      : null;
  const card = { loading, error: vectorsMessage, currency };

  return (
    <Box component="section" aria-labelledby="pocket-charts-heading">
      <Typography variant="h6" component="h2" id="pocket-charts-heading" gutterBottom>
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
            loading={positionsLoading}
            error={structureError}
            currency={currency}
          />
          {/* Over the card's top right corner, where its title leaves room. */}
          <ToggleButtonGroup
            exclusive
            size="small"
            value={split}
            aria-label="Podział struktury inwestycji"
            // Pressing the active button gives null: keep the current split.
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
        <ProfitCard scope="pocket" {...card} data={series.timeSeriesData} />
        <ValueVsDepositsCard scope="pocket" compact {...card} data={series.valueVsDepositsData} />
        <DrawdownCard {...card} data={series.riskData} />
      </Grid>
    </Box>
  );
};

export default PocketOverviewCharts;

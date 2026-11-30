import React, { useMemo, useState } from 'react';
import { Alert, Box } from '@mui/material';

import { useChartRange } from '../../hooks/useChartRange';
import { MAX_BENCHMARKS, MAX_POCKETS, toggleSelection } from '../../lib/chartSelection';
import type { Pocket } from '../../types/api';
import DateRangePicker from '../DateRangePicker';
import { CHART_COLORS } from './chartTheme';
import ComparisonChartsView from './ComparisonChartsView';
import { BenchmarkSelector, PortfolioSelector } from './PortfolioSelector';

interface ComparisonTabProps {
  pockets: Pocket[];
}

/** Several portfolios (and benchmarks) overlaid, with its own range. */
const ComparisonTab: React.FC<ComparisonTabProps> = ({ pockets }) => {
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [benchmarks, setBenchmarks] = useState<string[]>([]);

  // A deleted portfolio drops out of the selection; the view follows the list, in its order.
  const selectedPockets = useMemo(
    () => pockets.filter((pocket) => selectedIds.includes(pocket.id)),
    [pockets, selectedIds]
  );
  const colorById = useMemo(
    () => new Map(pockets.map((pocket, i) => [pocket.id, CHART_COLORS[i % CHART_COLORS.length]])),
    [pockets]
  );
  const { startDate, endDate, setRange } = useChartRange(selectedPockets.map((p) => p.id));

  return (
    <Box>
      {pockets.length > 0 && (
        <PortfolioSelector
          pockets={pockets}
          selectedIds={selectedIds}
          colorById={colorById}
          onToggle={(id) => setSelectedIds((prev) => toggleSelection(prev, id, MAX_POCKETS))}
        />
      )}

      <BenchmarkSelector
        selected={benchmarks}
        onToggle={(key) => setBenchmarks((prev) => toggleSelection(prev, key, MAX_BENCHMARKS))}
      />

      <Box mb={3}>
        <DateRangePicker startDate={startDate} endDate={endDate} onDateChange={setRange} />
      </Box>

      {selectedPockets.length === 0 ? (
        <Alert severity="info">Wybierz co najmniej jeden portfel.</Alert>
      ) : (
        <ComparisonChartsView
          pockets={selectedPockets}
          colorById={colorById}
          startDate={startDate}
          endDate={endDate}
          benchmarks={benchmarks}
        />
      )}
    </Box>
  );
};

export default ComparisonTab;

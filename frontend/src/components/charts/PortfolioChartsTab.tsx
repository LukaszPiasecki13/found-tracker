import React, { useState } from 'react';
import { Box } from '@mui/material';

import { useChartRange } from '../../hooks/useChartRange';
import { MAX_BENCHMARKS, toggleSelection } from '../../lib/chartSelection';
import type { Pocket } from '../../types/api';
import DateRangePicker from '../DateRangePicker';
import AccountChartsView from './AccountChartsView';
import PocketChartsView from './PocketChartsView';
import { ACCOUNT_VIEW, BenchmarkSelector, ViewSelector } from './PortfolioSelector';

interface PortfolioChartsTabProps {
  pockets: Pocket[];
}

/** Charts of the whole account or of one portfolio, with its own range and benchmarks. */
const PortfolioChartsTab: React.FC<PortfolioChartsTabProps> = ({ pockets }) => {
  const [view, setView] = useState(ACCOUNT_VIEW);
  const [benchmarks, setBenchmarks] = useState<string[]>([]);

  // A deleted portfolio falls back to the account view.
  const pocket = pockets.find((p) => String(p.id) === view);
  const { startDate, endDate, setRange } = useChartRange(pocket ? [pocket.id] : []);

  return (
    <Box>
      {pockets.length > 0 && (
        <ViewSelector pockets={pockets} value={pocket ? view : ACCOUNT_VIEW} onChange={setView} />
      )}

      <Box mb={3}>
        <DateRangePicker startDate={startDate} endDate={endDate} onDateChange={setRange} />
      </Box>

      {pocket ? (
        <>
          <BenchmarkSelector
            selected={benchmarks}
            onToggle={(key) => setBenchmarks((prev) => toggleSelection(prev, key, MAX_BENCHMARKS))}
          />
          <PocketChartsView
            pocket={pocket}
            startDate={startDate}
            endDate={endDate}
            benchmarks={benchmarks}
          />
        </>
      ) : (
        <AccountChartsView startDate={startDate} endDate={endDate} />
      )}
    </Box>
  );
};

export default PortfolioChartsTab;

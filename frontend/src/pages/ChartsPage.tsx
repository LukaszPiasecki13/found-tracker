import React, { useState } from 'react';
import { Box, Button, CircularProgress, Tab, Tabs, Typography } from '@mui/material';

import ComparisonTab from '../components/charts/ComparisonTab';
import PortfolioChartsTab from '../components/charts/PortfolioChartsTab';
import { usePockets } from '../hooks/usePockets';
import { getErrorMessage } from '../lib/errors';

type TabId = 'charts' | 'comparison';

// Two tabs: the account or one portfolio, and a comparison of several portfolios. Each tab keeps
// its own selection and date range; a tab visited once stays mounted so switching loses nothing.
const ChartsPage: React.FC = () => {
  const [tab, setTab] = useState<TabId>('charts');
  const [comparisonOpened, setComparisonOpened] = useState(false);
  const { data: pockets, isLoading, error, refetch } = usePockets();

  const changeTab = (_event: React.SyntheticEvent, value: TabId) => {
    setTab(value);
    if (value === 'comparison') setComparisonOpened(true);
  };

  return (
    <Box>
      <Typography variant="h4" component="h1" gutterBottom>
        Wykresy
      </Typography>

      <Tabs value={tab} onChange={changeTab} sx={{ mb: 3 }}>
        <Tab value="charts" label="Wykresy" id="charts-tab" aria-controls="charts-panel" />
        <Tab
          value="comparison"
          label="Porównanie"
          id="comparison-tab"
          aria-controls="comparison-panel"
        />
      </Tabs>

      {isLoading && (
        <Box display="flex" justifyContent="center" py={2}>
          <CircularProgress />
        </Box>
      )}

      {error && (
        <Box display="flex" alignItems="center" gap={2} mb={3}>
          <Typography color="error">
            Błąd podczas ładowania portfeli: {getErrorMessage(error)}
          </Typography>
          <Button variant="contained" onClick={() => void refetch()}>
            Spróbuj ponownie
          </Button>
        </Box>
      )}

      <Box role="tabpanel" id="charts-panel" aria-labelledby="charts-tab" hidden={tab !== 'charts'}>
        <PortfolioChartsTab pockets={pockets ?? []} />
      </Box>
      {comparisonOpened && (
        <Box
          role="tabpanel"
          id="comparison-panel"
          aria-labelledby="comparison-tab"
          hidden={tab !== 'comparison'}
        >
          <ComparisonTab pockets={pockets ?? []} />
        </Box>
      )}
    </Box>
  );
};

export default ChartsPage;

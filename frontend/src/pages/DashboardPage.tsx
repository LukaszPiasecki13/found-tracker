import { useMemo } from 'react';
import { Alert, Box, Typography, Divider } from '@mui/material';
import { PortfolioOverview } from '../components/PortfolioOverview';
import PocketsList from '../components/PocketsList';
import { useCurrencies, usePockets } from '../hooks/usePockets';
import { useAccountCurrency } from '../hooks/useAccountCurrency';
import { computeDashboardTotals } from '../lib/dashboard';

export default function DashboardPage() {
  const { data: pockets, isLoading: pocketsLoading } = usePockets();
  const { data: currencies, isLoading: currenciesLoading } = useCurrencies();
  const isLoading = pocketsLoading || currenciesLoading;

  const accountCurrency = useAccountCurrency();

  const totals = useMemo(
    () => computeDashboardTotals(pockets, currencies, accountCurrency),
    [pockets, currencies, accountCurrency]
  );

  return (
    <Box>
      <Typography variant="h4" component="h1" gutterBottom>
        Dashboard
      </Typography>

      {totals.isRateUnavailable && (
        <Alert severity="error" sx={{ mb: 2 }}>
          Brak kursu waluty konta ({accountCurrency}) — nie można przeliczyć sum portfeli.
        </Alert>
      )}
      {totals.unvaluedCount > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          Liczba portfeli z pozycjami bez kursu waluty: {totals.unvaluedCount} — nie są wliczone do
          sum poniżej.
        </Alert>
      )}

      <PortfolioOverview
        totalValue={totals.totalValue}
        totalProfit={totals.totalProfit}
        investedCapital={totals.totalDeposited}
        portfolioCount={totals.portfolioCount}
        returnPct={totals.returnPct}
        currencyCode={accountCurrency}
        isLoading={isLoading}
      />

      <Divider sx={{ my: 4 }} />

      <PocketsList />
    </Box>
  );
}

import type { ReactNode } from 'react';
import { Card, CardContent, Typography, Box, Grid, Skeleton } from '@mui/material';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import TrendingDownIcon from '@mui/icons-material/TrendingDown';
import AttachMoneyIcon from '@mui/icons-material/AttachMoney';
import PercentIcon from '@mui/icons-material/Percent';
import WalletIcon from '@mui/icons-material/AccountBalanceWallet';
import PortfoliosIcon from '@mui/icons-material/FolderSpecial';
import { formatMoney, formatPercent } from '../utils/formatMoney';

interface PortfolioOverviewProps {
  totalValue: number;
  totalProfit: number;
  investedCapital: number;
  portfolioCount: number;
  /**
   * TEMPORARY: a value-weighted average of the portfolios' TWR, shown as an
   * approximation. Replace with a true TWR of the combined portfolio (needs a
   * historical FX series, see ADR-0015). `null` when no portfolio has a return.
   */
  returnPct?: number | null;
  /** The currency the amounts are in (the account currency); PLN by default. */
  currencyCode?: string;
  isLoading?: boolean;
}

interface StatCardProps {
  label: string;
  icon: ReactNode;
  isLoading: boolean;
  value: ReactNode;
  valueColor?: string;
  footer: ReactNode;
}

const StatCard = ({ label, icon, isLoading, value, valueColor, footer }: StatCardProps) => (
  <Card sx={{ height: '100%' }}>
    <CardContent>
      <Box
        sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 2 }}
      >
        <Typography variant="body2" color="text.secondary">
          {label}
        </Typography>
        <Box sx={{ color: 'text.secondary', display: 'flex' }}>{icon}</Box>
      </Box>
      {isLoading ? (
        <Skeleton variant="text" width="60%" height={48} />
      ) : (
        <>
          <Typography variant="h4" component="p" sx={{ fontWeight: 700, mb: 1, color: valueColor }}>
            {value}
          </Typography>
          {footer}
        </>
      )}
    </CardContent>
  </Card>
);

export function PortfolioOverview({
  totalValue,
  totalProfit,
  investedCapital,
  portfolioCount,
  returnPct = null,
  currencyCode = 'PLN',
  isLoading = false,
}: PortfolioOverviewProps) {
  // Dashboard tiles round to whole units of the currency.
  const formatAmount = (value: number) => formatMoney(value, currencyCode, 'symbol', 0);
  const isGain = totalProfit >= 0;
  const profitColor = isGain ? 'success.main' : 'error.main';
  const TrendIcon = isGain ? TrendingUpIcon : TrendingDownIcon;
  // TEMPORARY (see `returnPct`): the weighted average of the portfolios' TWR; "—" when
  // no portfolio has a return, never a made-up 0%.
  const returnLabel = formatPercent(returnPct);

  return (
    <Box sx={{ width: '100%', py: 3 }}>
      <Grid container spacing={3}>
        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <StatCard
            label="Całkowita wartość"
            icon={<WalletIcon />}
            isLoading={isLoading}
            value={formatAmount(totalValue)}
            footer={
              <Box sx={{ display: 'flex', alignItems: 'center', color: profitColor }}>
                <TrendIcon sx={{ fontSize: 16, mr: 0.5 }} />
                <Typography variant="body2">
                  {formatAmount(totalProfit)} ({returnLabel})
                </Typography>
              </Box>
            }
          />
        </Grid>

        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <StatCard
            label="Zysk/Strata"
            icon={<PercentIcon />}
            isLoading={isLoading}
            value={`${isGain ? '+' : ''}${formatAmount(totalProfit)}`}
            valueColor={profitColor}
            footer={
              <Box sx={{ display: 'flex', alignItems: 'center', color: profitColor }}>
                <TrendIcon sx={{ fontSize: 16, mr: 0.5 }} />
                <Typography variant="body2">
                  {returnLabel}{' '}
                  <Typography component="span" variant="caption" color="text.secondary">
                    (przybliżenie TWR)
                  </Typography>
                </Typography>
              </Box>
            }
          />
        </Grid>

        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <StatCard
            label="Zainwestowane"
            icon={<AttachMoneyIcon />}
            isLoading={isLoading}
            value={formatAmount(investedCapital)}
            footer={
              <Typography variant="body2" color="text.secondary">
                Wpłaty netto
              </Typography>
            }
          />
        </Grid>

        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <StatCard
            label="Portfele"
            icon={<PortfoliosIcon />}
            isLoading={isLoading}
            value={portfolioCount}
            footer={
              <Typography variant="body2" color="text.secondary">
                Aktywnych portfeli
              </Typography>
            }
          />
        </Grid>
      </Grid>
    </Box>
  );
}

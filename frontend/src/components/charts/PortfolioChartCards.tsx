import React from 'react';
import { Grid } from '@mui/material';

import AreaChartCard from './AreaChartCard';
import LineChartCard from './LineChartCard';
import PieChartCard from './PieChartCard';
import type { ChartRow } from '../../utils/chartData';
import { formatAxisPercent } from '../../utils/formatMoney';

/** The charts shared by the account and a single portfolio; only titles and currency differ. */
export type ChartScope = 'account' | 'pocket';

interface BaseCardProps {
  data: ChartRow[];
  loading: boolean;
  error: string | null;
  /** Portfolio currency; the account charts leave it out. */
  currency?: string;
}

interface CardProps extends BaseCardProps {
  scope: ChartScope;
}

interface ValueCardProps extends CardProps {
  /** Half width at the default height, to sit in a two-column grid; full width by default. */
  compact?: boolean;
}

interface StackCardProps extends Omit<CardProps, 'data' | 'currency'> {
  data: { data: ChartRow[]; keys: string[] };
}

const HALF = { xs: 12, md: 6 } as const;

export const ValueVsDepositsCard: React.FC<ValueCardProps> = ({
  scope,
  compact = false,
  ...rest
}) => {
  const isAccount = scope === 'account';
  const valueLabel = isAccount ? 'Wartość konta' : 'Wartość portfela';
  return (
    <Grid size={compact ? HALF : { xs: 12 }}>
      <LineChartCard
        title={isAccount ? 'Wartość konta i wpłaty netto' : 'Wartość portfela vs Wpłaty netto'}
        subtitle={
          isAccount
            ? 'Łączna wartość wszystkich portfeli i suma wpłat minus wypłaty'
            : 'Porównanie wartości portfela z sumą wpłat'
        }
        dataKeys={[valueLabel, 'Wpłaty netto']}
        colors={['#1976d2', '#ed6c02']}
        height={compact ? 300 : 350}
        {...rest}
      />
    </Grid>
  );
};

export const ProfitCard: React.FC<CardProps> = ({ scope, ...rest }) => (
  <Grid size={HALF}>
    <LineChartCard
      title="Zysk / Strata"
      subtitle={scope === 'account' ? 'Profit/loss całego konta w czasie' : 'Profit/loss w czasie'}
      dataKeys={['profit']}
      labels={{ profit: 'Zysk / Strata' }}
      colors={['#2e7d32']}
      showReferenceLine
      {...rest}
    />
  </Grid>
);

export const CostBalanceCard: React.FC<BaseCardProps> = (props) => (
  <Grid size={HALF}>
    <LineChartCard
      title="Saldo kosztów transakcji"
      subtitle="Koszty nabycia pomniejszone o wpływy ze sprzedaży i opłaty"
      dataKeys={['transaction_cost']}
      labels={{ transaction_cost: 'Saldo kosztów' }}
      colors={['#d32f2f']}
      {...props}
    />
  </Grid>
);

export const FreeCashCard: React.FC<CardProps> = ({ scope, ...rest }) => (
  <Grid size={HALF}>
    <LineChartCard
      title="Wolna gotówka"
      subtitle={
        scope === 'account'
          ? 'Dostępne środki pieniężne wszystkich portfeli'
          : 'Dostępne środki pieniężne'
      }
      dataKeys={['free_cash']}
      labels={{ free_cash: 'Wolna gotówka' }}
      colors={['#0288d1']}
      {...rest}
    />
  </Grid>
);

interface ReturnCardProps extends BaseCardProps {
  /** Extra lines (benchmarks) next to the return line. */
  extraKeys?: string[];
  extraLabels?: Record<string, string>;
  extraColors?: string[];
}

export const ReturnCard: React.FC<ReturnCardProps> = ({
  extraKeys = [],
  extraLabels = {},
  extraColors = [],
  ...rest
}) => (
  <Grid size={HALF}>
    <LineChartCard
      title="Zwrot (%)"
      subtitle="Skumulowany zwrot ważony czasem (TWR) od początku zakresu: nie zależy od momentu wpłat"
      dataKeys={['return_percent', ...extraKeys]}
      labels={{ return_percent: 'Zwrot', ...extraLabels }}
      colors={['#00838f', ...extraColors]}
      dashedKeys={extraKeys}
      percent
      yAxisFormatter={formatAxisPercent}
      showReferenceLine
      {...rest}
    />
  </Grid>
);

export const XirrCard: React.FC<BaseCardProps> = (props) => (
  <Grid size={HALF}>
    <LineChartCard
      title="XIRR (%)"
      subtitle="Rzeczywista roczna stopa zwrotu; pokazywana od trzech miesięcy po pierwszej wpłacie"
      dataKeys={['xirr']}
      labels={{ xirr: 'XIRR' }}
      colors={['#6a1b9a']}
      percent
      yAxisFormatter={formatAxisPercent}
      showReferenceLine
      {...props}
    />
  </Grid>
);

export const DrawdownCard: React.FC<BaseCardProps> = (props) => (
  <Grid size={HALF}>
    <LineChartCard
      title="Drawdown (%)"
      subtitle="Spadek od szczytu zwrotu skumulowanego (wpłaty go nie zmieniają)"
      dataKeys={['drawdown']}
      labels={{ drawdown: 'Drawdown' }}
      colors={['#c62828']}
      percent
      yAxisFormatter={formatAxisPercent}
      {...props}
    />
  </Grid>
);

interface CurrencySplitCardProps {
  data: { name: string; value: number }[];
  loading: boolean;
  error: string | null;
  /** Currency the split is expressed in; the account falls back to a generic phrase. */
  currency?: string;
}

export const CurrencySplitCard: React.FC<CurrencySplitCardProps> = ({ currency, ...rest }) => (
  <Grid size={HALF}>
    <PieChartCard
      title="Podział na waluty"
      subtitle={`Bieżąca wartość wg waluty waloru, w ${currency ?? 'walucie konta'}`}
      currency={currency}
      {...rest}
    />
  </Grid>
);

export const AssetClassesCard: React.FC<StackCardProps> = ({ scope, data, error, loading }) => (
  <Grid size={HALF}>
    <AreaChartCard
      title="Klasy aktywów — stos"
      subtitle={
        scope === 'account'
          ? 'Wartość klas aktywów wszystkich portfeli w czasie'
          : 'Wartość klas aktywów w czasie (w walucie portfela)'
      }
      data={data.data}
      dataKeys={data.keys}
      loading={loading}
      error={error ?? (data.keys.length === 0 ? 'Brak danych o klasach aktywów' : null)}
    />
  </Grid>
);

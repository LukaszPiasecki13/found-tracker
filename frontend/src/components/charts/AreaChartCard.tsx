import React from 'react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import ChartCard from './ChartCard';
import { CHART_COLORS, GRID_STROKE, tooltipValue } from './chartTheme';
import { formatAxisMonth, formatCompact, formatDate } from '../../utils/formatMoney';

interface AreaChartCardProps {
  title: string;
  subtitle?: string;
  data: ReadonlyArray<Record<string, unknown>>;
  dataKeys: string[];
  colors?: string[];
  loading?: boolean;
  error?: string | null;
  height?: number;
  stacked?: boolean;
  currency?: string;
}

const AreaChartCard: React.FC<AreaChartCardProps> = ({
  title,
  subtitle,
  data,
  dataKeys,
  colors = CHART_COLORS,
  loading = false,
  error = null,
  height = 300,
  stacked = true,
  currency,
}) => (
  <ChartCard title={title} subtitle={subtitle} loading={loading} error={error} height={height}>
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={[...data]} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} />
        <XAxis
          dataKey="date"
          tick={{ fontSize: 11 }}
          tickFormatter={formatAxisMonth}
          interval="preserveStartEnd"
        />
        <YAxis tick={{ fontSize: 11 }} tickFormatter={formatCompact} width={60} />
        <Tooltip
          formatter={(value: unknown) => tooltipValue(value, currency)}
          labelFormatter={(label: unknown) => (typeof label === 'string' ? formatDate(label) : '')}
        />
        <Legend wrapperStyle={{ fontSize: 11 }} />
        {dataKeys.map((key, i) => (
          <Area
            key={key}
            type="monotone"
            dataKey={key}
            stackId={stacked ? '1' : undefined}
            stroke={colors[i % colors.length]}
            fill={colors[i % colors.length]}
            fillOpacity={0.6}
            name={key}
            isAnimationActive={false}
          />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  </ChartCard>
);

export default AreaChartCard;

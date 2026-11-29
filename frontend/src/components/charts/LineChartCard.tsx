import React from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts';
import ChartCard from './ChartCard';
import { CHART_COLORS, GRID_STROKE, tooltipValue } from './chartTheme';
import { formatAxisMonth, formatCompact, formatDate } from '../../utils/formatMoney';

interface LineChartCardProps {
  title: string;
  subtitle?: string;
  data: ReadonlyArray<Record<string, unknown>>;
  dataKeys: string[];
  /** Legend/tooltip name per data key; the key itself when missing. Lets data keys be
   *  ids while user-chosen names (which may be anything, even "date") are only labels. */
  labels?: Record<string, string>;
  colors?: string[];
  loading?: boolean;
  error?: string | null;
  height?: number;
  yAxisFormatter?: (value: number) => string;
  showReferenceLine?: boolean; // line at y=0
  currency?: string; // currency code (e.g., 'PLN')
  /** The values are percents: the tooltip shows a percent sign. */
  percent?: boolean;
  /** Dashed lines for these keys (benchmarks next to portfolios). */
  dashedKeys?: string[];
}

const LineChartCard: React.FC<LineChartCardProps> = ({
  title,
  subtitle,
  data,
  dataKeys,
  labels,
  colors = CHART_COLORS,
  loading = false,
  error = null,
  height = 300,
  yAxisFormatter = formatCompact,
  showReferenceLine = false,
  currency,
  percent = false,
  dashedKeys = [],
}) => (
  <ChartCard
    title={title}
    subtitle={subtitle}
    loading={loading}
    // A chart without a single point (an empty portfolio) says so instead of drawing axes.
    error={error ?? (data.length === 0 ? 'Brak danych' : null)}
    height={height}
  >
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={[...data]} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} />
        <XAxis
          dataKey="date"
          tick={{ fontSize: 11 }}
          tickFormatter={formatAxisMonth}
          interval="preserveStartEnd"
        />
        <YAxis
          tick={{ fontSize: 11 }}
          tickFormatter={yAxisFormatter}
          width={60}
          label={
            currency
              ? { value: `Wartość (${currency})`, angle: -90, position: 'insideLeft' }
              : undefined
          }
        />
        <Tooltip
          formatter={(value: unknown) => tooltipValue(value, currency, percent)}
          labelFormatter={(label: unknown) => (typeof label === 'string' ? formatDate(label) : '')}
        />
        {dataKeys.length > 1 && <Legend />}
        {showReferenceLine && <ReferenceLine y={0} stroke="#999" strokeDasharray="3 3" />}
        {dataKeys.map((key, i) => (
          <Line
            key={key}
            type="monotone"
            dataKey={key}
            stroke={colors[i % colors.length]}
            strokeWidth={2}
            strokeDasharray={dashedKeys.includes(key) ? '6 3' : undefined}
            dot={false}
            name={labels?.[key] ?? key}
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  </ChartCard>
);

export default LineChartCard;

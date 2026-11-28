import React from 'react';
import { PieChart, Pie, Cell, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { Box, Typography } from '@mui/material';
import ChartCard from './ChartCard';
import { CHART_COLORS, sliceLabelPosition, tooltipValue } from './chartTheme';
import type { SliceLabelProps } from './chartTheme';

interface PieDataItem {
  name: string;
  value: number;
}

interface PieChartCardProps {
  title: string;
  subtitle?: string;
  data: PieDataItem[];
  colors?: string[];
  loading?: boolean;
  error?: string | null;
  height?: number;
  currency?: string;
}

const renderSliceLabel = (props: SliceLabelProps) => {
  const position = sliceLabelPosition(props);
  if (!position) return null;
  return (
    <text
      x={position.x}
      y={position.y}
      fill="white"
      textAnchor="middle"
      dominantBaseline="central"
      fontSize={12}
      fontWeight={600}
    >
      {position.text}
    </text>
  );
};

const PieChartCard: React.FC<PieChartCardProps> = ({
  title,
  subtitle,
  data,
  colors = CHART_COLORS,
  loading = false,
  error = null,
  height = 300,
  currency,
}) => {
  const positiveData = data.filter((d) => d.value > 0);

  return (
    <ChartCard title={title} subtitle={subtitle} loading={loading} error={error} height={height}>
      {positiveData.length === 0 ? (
        <Box display="flex" alignItems="center" justifyContent="center" height="100%">
          <Typography variant="body2" color="text.secondary">
            Brak danych
          </Typography>
        </Box>
      ) : (
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={positiveData}
              cx="50%"
              cy="50%"
              labelLine={false}
              label={renderSliceLabel}
              outerRadius="80%"
              dataKey="value"
              isAnimationActive={false}
            >
              {positiveData.map((entry, index) => (
                <Cell key={entry.name} fill={colors[index % colors.length]} />
              ))}
            </Pie>
            <Tooltip formatter={(value: unknown) => tooltipValue(value, currency)} />
            <Legend
              layout="vertical"
              verticalAlign="middle"
              align="right"
              wrapperStyle={{ fontSize: 12 }}
            />
          </PieChart>
        </ResponsiveContainer>
      )}
    </ChartCard>
  );
};

export default PieChartCard;

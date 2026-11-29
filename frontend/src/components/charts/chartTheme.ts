import { NO_VALUE, formatNumber } from '../../utils/formatMoney';

/** Series colors shared by every chart, so one portfolio keeps its color across charts. */
export const CHART_COLORS = [
  '#1976d2',
  '#9c27b0',
  '#2e7d32',
  '#ed6c02',
  '#d32f2f',
  '#0288d1',
  '#7b1fa2',
  '#388e3c',
  '#f57c00',
  '#c62828',
  '#00838f',
  '#6a1b9a',
  '#558b2f',
  '#e65100',
  '#ad1457',
  '#0277bd',
  '#4527a0',
  '#33691e',
  '#bf360c',
  '#880e4f',
];

export const GRID_STROKE = '#e0e0e0';

// Slices below this share get no label: the text would not fit.
const MIN_LABELED_SHARE = 0.05;
const RADIAN = Math.PI / 180;

export interface SliceLabelProps {
  cx?: number;
  cy?: number;
  midAngle?: number;
  innerRadius?: number;
  outerRadius?: number;
  percent?: number;
}

/**
 * Percent label in the middle of a pie slice. Zero is a valid value for every input (a
 * full pie has `innerRadius` 0, a slice can sit at angle 0), so only missing ones skip it.
 */
export const sliceLabelPosition = ({
  cx,
  cy,
  midAngle,
  innerRadius,
  outerRadius,
  percent,
}: SliceLabelProps): { x: number; y: number; text: string } | null => {
  if (
    cx == null ||
    cy == null ||
    midAngle == null ||
    innerRadius == null ||
    outerRadius == null ||
    percent == null
  ) {
    return null;
  }
  if (percent < MIN_LABELED_SHARE) return null;
  const radius = innerRadius + (outerRadius - innerRadius) * 0.5;
  return {
    x: cx + radius * Math.cos(-midAngle * RADIAN),
    y: cy + radius * Math.sin(-midAngle * RADIAN),
    text: `${(percent * 100).toFixed(0)}%`,
  };
};

/** Tooltip value: two decimals and the currency, or a percent sign when `percent` is set;
 *  a gap (null) is "—", not 0. */
export const tooltipValue = (value: unknown, currency?: string, percent = false): string => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return NO_VALUE;
  const formatted = formatNumber(value, 2);
  if (percent) return `${formatted}%`;
  return currency ? `${formatted} ${currency}` : formatted;
};

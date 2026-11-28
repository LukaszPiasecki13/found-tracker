import type { OperationType } from '../types/api';

type ChipColor = 'success' | 'warning' | 'info' | 'error' | 'primary' | 'default';

/** Which way an operation moves the portfolio's cash. */
export type CashDirection = 'in' | 'out' | 'none';

interface OperationTypeMeta {
  label: string;
  color: ChipColor;
  cash: CashDirection;
}

const OPERATION_TYPES: Record<OperationType, OperationTypeMeta> = {
  buy: { label: 'Kupno', color: 'success', cash: 'out' },
  sell: { label: 'Sprzedaż', color: 'warning', cash: 'in' },
  deposit: { label: 'Wpłata', color: 'info', cash: 'in' },
  withdrawal: { label: 'Wypłata', color: 'error', cash: 'out' },
  dividend: { label: 'Dywidenda', color: 'primary', cash: 'in' },
  interest: { label: 'Odsetki', color: 'info', cash: 'in' },
  fee: { label: 'Opłata', color: 'warning', cash: 'out' },
  split: { label: 'Split', color: 'default', cash: 'none' },
};

// The API may return a type this client does not know yet: show it as-is, never crash.
const metaOf = (type: string): OperationTypeMeta | undefined =>
  OPERATION_TYPES[type as OperationType];

export const getOperationTypeLabel = (type: string): string => metaOf(type)?.label ?? type;

export const getOperationTypeColor = (type: string): ChipColor => metaOf(type)?.color ?? 'default';

export const getCashDirection = (type: string): CashDirection => metaOf(type)?.cash ?? 'none';

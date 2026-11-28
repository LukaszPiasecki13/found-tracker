import { describe, expect, it } from 'vitest';
import type { OperationType } from '../types/api';
import { getCashDirection, getOperationTypeColor, getOperationTypeLabel } from './operations';

const ALL_TYPES: OperationType[] = [
  'buy',
  'sell',
  'deposit',
  'withdrawal',
  'dividend',
  'interest',
  'fee',
  'split',
];

describe('operation type metadata', () => {
  it.each(ALL_TYPES)('has a Polish label for %s', (type) => {
    expect(getOperationTypeLabel(type)).not.toBe(type);
  });

  it('moves cash the way the ledger does', () => {
    expect(ALL_TYPES.map((type) => [type, getCashDirection(type)])).toEqual([
      ['buy', 'out'],
      ['sell', 'in'],
      ['deposit', 'in'],
      ['withdrawal', 'out'],
      ['dividend', 'in'],
      ['interest', 'in'],
      ['fee', 'out'],
      ['split', 'none'],
    ]);
  });

  it('shows an unknown type as-is instead of failing', () => {
    expect(getOperationTypeLabel('transfer')).toBe('transfer');
    expect(getOperationTypeColor('transfer')).toBe('default');
    expect(getCashDirection('transfer')).toBe('none');
  });
});

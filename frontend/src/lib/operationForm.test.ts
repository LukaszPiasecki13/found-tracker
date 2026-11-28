import { describe, expect, it } from 'vitest';
import type { Operation } from '../types/api';
import { buildChanges, isOperationFormValid, toForm } from './operationForm';

const buy: Operation = {
  id: 7,
  portfolio_id: 1,
  asset_id: 3,
  asset: null,
  operation_type: 'buy',
  quantity: 10,
  price: 100,
  amount: 1005,
  fee: 5,
  fx_rate: 4,
  notes: '',
  operation_date: '2024-03-01T00:00:00',
  created_at: '2024-03-01T10:00:00',
};

const deposit: Operation = {
  ...buy,
  id: 8,
  asset_id: null,
  operation_type: 'deposit',
  quantity: null,
  price: null,
  amount: 1000,
  fee: 0,
  fx_rate: 1,
};

describe('toForm', () => {
  it('turns an operation into form text, empty for missing quantity/price', () => {
    expect(toForm(deposit)).toMatchObject({
      quantity: '',
      price: '',
      amount: '1000',
      operationDate: '2024-03-01',
    });
  });
});

describe('buildChanges', () => {
  it('sends nothing when nothing changed', () => {
    expect(buildChanges(buy, toForm(buy))).toEqual({});
  });

  it('sends only the changed fields', () => {
    const form = { ...toForm(buy), quantity: '12', notes: 'korekta' };
    expect(buildChanges(buy, form)).toEqual({ quantity: 12, notes: 'korekta' });
  });

  it('accepts a decimal comma', () => {
    expect(buildChanges(buy, { ...toForm(buy), price: '101,5' })).toEqual({ price: 101.5 });
  });

  it('never sends trade fields for a cash operation', () => {
    const form = { ...toForm(deposit), quantity: '5', amount: '1500' };
    expect(buildChanges(deposit, form)).toEqual({ amount: 1500 });
  });

  it('sends a new date as YYYY-MM-DD', () => {
    expect(buildChanges(buy, { ...toForm(buy), operationDate: '2024-03-05' })).toEqual({
      operation_date: '2024-03-05',
    });
  });
});

describe('isOperationFormValid', () => {
  it('accepts the stored operation', () => {
    expect(isOperationFormValid('buy', toForm(buy))).toBe(true);
    expect(isOperationFormValid('deposit', toForm(deposit))).toBe(true);
  });

  it.each([
    ['empty quantity', { quantity: '' }],
    ['zero price', { price: '0' }],
    ['negative fee', { fee: '-1' }],
    ['empty fee', { fee: '' }],
    ['no rate', { fxRate: '' }],
    ['no date', { operationDate: '' }],
  ])('rejects a trade with %s', (_label, override) => {
    expect(isOperationFormValid('buy', { ...toForm(buy), ...override })).toBe(false);
  });

  it('ignores trade fields on a deposit but needs its amount', () => {
    expect(isOperationFormValid('deposit', { ...toForm(deposit), quantity: 'x' })).toBe(true);
    expect(isOperationFormValid('deposit', { ...toForm(deposit), amount: '0' })).toBe(false);
  });
});

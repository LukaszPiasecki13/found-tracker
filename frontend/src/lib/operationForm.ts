import dayjs from 'dayjs';
import type { Operation, UpdateOperationRequest } from '../types/api';
import { parseDecimalInput } from './trade';

/** The edit form keeps every field as typed text. */
export interface OperationForm {
  quantity: string;
  price: string;
  amount: string;
  fee: string;
  fxRate: string;
  operationDate: string;
  notes: string;
}

// Which fields the ledger reads for each type (see `OperationValidator` in the backend domain).
const TRADE_TYPES: readonly string[] = ['buy', 'sell'];
const AMOUNT_TYPES: readonly string[] = ['deposit', 'withdrawal', 'dividend', 'interest', 'fee'];
const FX_TYPES: readonly string[] = ['buy', 'sell', 'dividend'];

export interface OperationFields {
  isTrade: boolean;
  hasAmount: boolean;
  hasFx: boolean;
}

export const operationFields = (type: string): OperationFields => ({
  isTrade: TRADE_TYPES.includes(type),
  hasAmount: AMOUNT_TYPES.includes(type),
  hasFx: FX_TYPES.includes(type),
});

const dayOf = (date: string) => dayjs(date).format('YYYY-MM-DD');

export const toForm = (operation: Operation): OperationForm => ({
  quantity: operation.quantity != null ? String(operation.quantity) : '',
  price: operation.price != null ? String(operation.price) : '',
  amount: String(operation.amount),
  fee: String(operation.fee),
  fxRate: String(operation.fx_rate),
  operationDate: dayOf(operation.operation_date),
  notes: operation.notes ?? '',
});

const isPositive = (value: string) => (parseDecimalInput(value) ?? 0) > 0;
const isNonNegative = (value: string) => (parseDecimalInput(value) ?? -1) >= 0;

/** Shape checks for the fields the operation's type uses; the ledger rules stay server-side. */
export const isOperationFormValid = (type: string, form: OperationForm): boolean => {
  const { isTrade, hasAmount, hasFx } = operationFields(type);
  return (
    form.operationDate !== '' &&
    isNonNegative(form.fee) &&
    (!isTrade || (isPositive(form.quantity) && isPositive(form.price))) &&
    (!hasAmount || isPositive(form.amount)) &&
    (!hasFx || isPositive(form.fxRate))
  );
};

/** Only the fields that differ from the stored operation (PATCH); call on a valid form. */
export const buildChanges = (operation: Operation, form: OperationForm): UpdateOperationRequest => {
  const changes: UpdateOperationRequest = {};
  const { isTrade, hasAmount, hasFx } = operationFields(operation.operation_type);
  const num = (value: string) => parseDecimalInput(value) ?? 0;

  if (isTrade && num(form.quantity) !== operation.quantity) {
    changes.quantity = num(form.quantity);
  }
  if (isTrade && num(form.price) !== operation.price) {
    changes.price = num(form.price);
  }
  if (hasAmount && num(form.amount) !== operation.amount) {
    changes.amount = num(form.amount);
  }
  if (num(form.fee) !== operation.fee) {
    changes.fee = num(form.fee);
  }
  if (hasFx && num(form.fxRate) !== operation.fx_rate) {
    changes.fx_rate = num(form.fxRate);
  }
  if (form.notes !== (operation.notes ?? '')) {
    changes.notes = form.notes;
  }
  if (form.operationDate !== dayOf(operation.operation_date)) {
    changes.operation_date = form.operationDate;
  }
  return changes;
};

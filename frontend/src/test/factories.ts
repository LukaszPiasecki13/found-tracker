import type { Asset, Currency, Operation, Pocket, Position } from '../types/api';

/** Complete test objects: pass only what the test is about, no `as` casts. */

export const currency = (overrides: Partial<Currency> = {}): Currency => ({
  id: 1,
  code: 'PLN',
  exchange_rate: 1,
  base_currency_id: null,
  ...overrides,
});

export const asset = (overrides: Partial<Asset> = {}): Asset => ({
  id: 3,
  ticker: 'AAPL',
  name: 'Apple',
  asset_class: { id: 1, name: 'Stock' },
  currency: currency({ id: 2, code: 'USD' }),
  current_price: 100,
  exchange: 'NASDAQ',
  sector: null,
  updated_at: '2024-01-01T00:00:00',
  ...overrides,
});

export const pocket = (overrides: Partial<Pocket> = {}): Pocket => ({
  id: 1,
  owner_id: 1,
  name: 'IKE',
  base_currency: currency(),
  cash_balance: 0,
  total_deposited: 0,
  is_active: true,
  created_at: '2024-01-01',
  updated_at: '2024-01-01',
  ...overrides,
});

export const position = (overrides: Partial<Position> = {}): Position => ({
  id: 5,
  portfolio_id: 1,
  asset_id: 3,
  asset: asset(),
  quantity: 10,
  average_buy_price: 90,
  average_fx_rate: 1,
  total_fees: 0,
  total_dividends: 0,
  opened_at: '2024-01-01',
  updated_at: '2024-01-01',
  ...overrides,
});

export const operation = (overrides: Partial<Operation> = {}): Operation => ({
  id: 1,
  portfolio_id: 1,
  asset_id: null,
  asset: null,
  operation_type: 'deposit',
  quantity: null,
  price: null,
  amount: 1000,
  fee: 0,
  fx_rate: 1,
  notes: '',
  operation_date: '2024-03-01',
  created_at: '2024-03-01T10:00:00',
  ...overrides,
});

import { describe, expect, it } from 'vitest';
import type { Currency, Pocket } from '../types/api';
import { computeDashboardTotals } from './dashboard';

// `exchange_rate` is the value of one unit in USD (the system currency): 1 PLN = 0.25 USD,
// 1 EUR = 1.25 USD, so 1 EUR = 5 PLN.
const currency = (id: number, code: string, exchange_rate: number): Currency => ({
  id,
  code,
  exchange_rate,
  base_currency_id: null,
});
const PLN = currency(1, 'PLN', 0.25);
const EUR = currency(2, 'EUR', 1.25);
const USD = currency(3, 'USD', 1);

const pocket = (overrides: Partial<Pocket>): Pocket => ({
  id: 1,
  owner_id: 1,
  name: 'P',
  base_currency: PLN,
  cash_balance: 0,
  total_deposited: 0,
  is_active: true,
  start_date: null,
  created_at: '2024-01-01',
  updated_at: '2024-01-01',
  ...overrides,
});

describe('computeDashboardTotals', () => {
  it('sums PLN portfolios as they are', () => {
    const totals = computeDashboardTotals(
      [
        pocket({
          total_value: 1000,
          total_deposited: 800,
          total_profit_loss: 200,
          total_return_pct: 25,
        }),
      ],
      [PLN]
    );
    expect(totals).toMatchObject({
      totalValue: 1000,
      totalDeposited: 800,
      totalProfit: 200,
      returnPct: 25,
    });
  });

  it('converts another base currency to PLN through the USD quotes', () => {
    // 90 EUR = 112.5 USD = 450 PLN
    const totals = computeDashboardTotals(
      [pocket({ base_currency: EUR, total_value: 90 })],
      [PLN, EUR]
    );
    expect(totals.totalValue).toBeCloseTo(450);
  });

  it('sums in the account currency it is given', () => {
    // 1000 PLN = 250 USD; 90 EUR = 112.5 USD; together 362.5 USD.
    const totals = computeDashboardTotals(
      [
        pocket({ id: 1, total_value: 1000 }),
        pocket({ id: 2, base_currency: EUR, total_value: 90 }),
      ],
      [PLN, EUR, USD],
      'USD'
    );
    expect(totals.totalValue).toBeCloseTo(362.5);
    expect(totals.isRateUnavailable).toBe(false);
  });

  it('reports a missing rate of the account currency', () => {
    const totals = computeDashboardTotals([pocket({ total_value: 1000 })], [PLN, EUR], 'USD');
    expect(totals).toMatchObject({ isRateUnavailable: true, totalValue: 0 });
  });

  it('weights each portfolio TWR by its value in PLN', () => {
    const totals = computeDashboardTotals(
      [
        pocket({ id: 1, total_value: 3000, total_return_pct: 10 }),
        pocket({ id: 2, total_value: 1000, total_return_pct: -10 }),
        pocket({ id: 3, total_value: 5000, total_return_pct: null }),
      ],
      [PLN]
    );
    expect(totals.returnPct).toBeCloseTo(5);
  });

  it('leaves a portfolio without a currency rate out of every sum', () => {
    const totals = computeDashboardTotals(
      [
        pocket({ id: 1, total_value: 1000, total_deposited: 1000, total_profit_loss: 0 }),
        pocket({
          id: 2,
          total_value: null,
          total_deposited: 500,
          total_profit_loss: null,
          rate_missing: true,
        }),
      ],
      [PLN]
    );
    expect(totals).toMatchObject({
      totalValue: 1000,
      totalDeposited: 1000,
      unvaluedCount: 1,
      portfolioCount: 2,
    });
  });

  it('uses the cash balance of a portfolio without a valuation', () => {
    expect(computeDashboardTotals([pocket({ cash_balance: 250 })], [PLN]).totalValue).toBe(250);
  });

  it('reports a missing PLN rate instead of producing wrong sums', () => {
    const totals = computeDashboardTotals([pocket({ total_value: 1000 })], [EUR]);
    expect(totals).toMatchObject({
      isRateUnavailable: true,
      totalValue: 0,
      returnPct: null,
      portfolioCount: 1,
    });
  });

  it('is empty while data loads', () => {
    expect(computeDashboardTotals(undefined, undefined)).toMatchObject({
      totalValue: 0,
      portfolioCount: 0,
      isRateUnavailable: false,
    });
  });
});

import type { Currency, Pocket } from '../types/api';

// The account currency while the user has not chosen one (the backend falls back to it too).
export const DEFAULT_ACCOUNT_CURRENCY = 'PLN';

export interface DashboardTotals {
  totalValue: number;
  totalDeposited: number;
  totalProfit: number;
  /** TEMPORARY: value-weighted average TWR of the portfolios; null when none has one. */
  returnPct: number | null;
  portfolioCount: number;
  /** Portfolios left out of the sums because a position has no currency rate. */
  unvaluedCount: number;
  /** No rate for the account currency: nothing can be converted, every sum is 0. */
  isRateUnavailable: boolean;
}

const toNumber = (value: number | null | undefined): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * Sums of all portfolios in the account currency `displayCurrency`. `Currency.exchange_rate`
 * is the value of one unit in USD (the system currency), so an amount in a portfolio's base
 * currency converts with `base rate / display rate`. A portfolio with a position lacking a
 * currency rate has no value or profit (null): it is left out of every sum (value, deposits
 * and profit alike) so the percentage stays consistent.
 */
export function computeDashboardTotals(
  pockets: Pocket[] | undefined,
  currencies: Currency[] | undefined,
  displayCurrency: string = DEFAULT_ACCOUNT_CURRENCY
): DashboardTotals {
  const displayRate = toNumber(currencies?.find((c) => c.code === displayCurrency)?.exchange_rate);
  const portfolioCount = pockets?.length ?? 0;
  const unvaluedCount = pockets?.filter((pocket) => pocket.rate_missing === true).length ?? 0;
  const empty: DashboardTotals = {
    totalValue: 0,
    totalDeposited: 0,
    totalProfit: 0,
    returnPct: null,
    portfolioCount,
    unvaluedCount,
    isRateUnavailable: !!currencies && displayRate <= 0,
  };
  if (!pockets || displayRate <= 0) return empty;

  const valued = pockets.filter((pocket) => pocket.rate_missing !== true);
  const toDisplay = (pocket: Pocket, amount: number | null | undefined) =>
    toNumber(amount) * (toNumber(pocket.base_currency.exchange_rate) / displayRate);
  const sum = (pick: (pocket: Pocket) => number | null | undefined) =>
    valued.reduce((total, pocket) => total + toDisplay(pocket, pick(pocket)), 0);

  // TEMPORARY approximation (see PortfolioOverview `returnPct`): each portfolio's
  // TWR weighted by its current value in the account currency. Portfolios without a return are left out.
  const withReturn = valued.filter((pocket) => pocket.total_return_pct != null);
  const weight = (pocket: Pocket) => toDisplay(pocket, pocket.total_value ?? pocket.cash_balance);
  const weightSum = withReturn.reduce((total, pocket) => total + weight(pocket), 0);
  const returnPct =
    weightSum > 0
      ? withReturn.reduce(
          (total, pocket) => total + weight(pocket) * toNumber(pocket.total_return_pct),
          0
        ) / weightSum
      : null;

  return {
    ...empty,
    totalValue: sum((pocket) => pocket.total_value ?? pocket.cash_balance),
    totalDeposited: sum((pocket) => pocket.total_deposited),
    totalProfit: sum((pocket) => pocket.total_profit_loss),
    returnPct,
  };
}

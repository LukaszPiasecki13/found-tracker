// Preview of a buy/sell before it is sent. It mirrors the backend ledger
// (`portfolios/domain/ledger.py`): the fee is in the asset's currency and is converted
// together with the trade value, so
//   buy:  cash -= (quantity * price + fee) * fx_rate
//   sell: cash += (quantity * price - fee) * fx_rate
// The backend recomputes everything in Decimal; this is display only.

export interface TradeInput {
  quantity: number;
  price: number;
  /** In the asset's currency. */
  fee: number;
  /** One unit of the asset's currency in the portfolio's currency. */
  fxRate: number;
}

export interface TradeTotals {
  /** quantity * price, in the asset's currency. */
  grossAssetCurrency: number;
  /** Gross with the fee added (buy) or taken off (sell), in the asset's currency. */
  netAssetCurrency: number;
  /** What leaves (buy) or reaches (sell) the portfolio's cash, in its currency. */
  totalPortfolioCurrency: number;
}

export type TradeSide = 'buy' | 'sell';

export function tradeTotals(
  side: TradeSide,
  { quantity, price, fee, fxRate }: TradeInput
): TradeTotals {
  const gross = quantity * price;
  const net = side === 'buy' ? gross + fee : gross - fee;
  return {
    grossAssetCurrency: gross,
    netAssetCurrency: net,
    totalPortfolioCurrency: net * fxRate,
  };
}

/**
 * A number typed into a form field, or null when the field is empty or not a number.
 * Accepts a decimal comma, which Polish users type by habit.
 */
export function parseDecimalInput(value: string | null | undefined): number | null {
  if (value == null) return null;
  const normalized = value.trim().replace(',', '.');
  if (normalized === '') return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Builds the preview only when every input is a valid number; otherwise null. */
export function tradePreview(
  side: TradeSide,
  fields: { quantity: string; price: string; fee: string; fxRate: string }
): TradeTotals | null {
  const quantity = parseDecimalInput(fields.quantity);
  const price = parseDecimalInput(fields.price);
  // An empty fee means no fee; an empty rate means the rate is still unknown.
  const fee = parseDecimalInput(fields.fee) ?? 0;
  const fxRate = parseDecimalInput(fields.fxRate);
  if (quantity == null || price == null || fxRate == null) return null;
  if (quantity <= 0 || price <= 0 || fee < 0 || fxRate <= 0) return null;
  return tradeTotals(side, { quantity, price, fee, fxRate });
}

"""Pydantic schemas of the account-wide positions read model.

All the money is in the account currency (`currency`): each portfolio's figures
are converted at the current rate, then added up per asset. The values per portfolio
stay what the portfolio's own FIFO produced (business ADR-0002); only the sum is new.
"""

from pydantic import BaseModel

from app.core.schemas import DecimalNumber
from app.modules.assets.schemas.assets import AssetDetailResponse
from app.modules.portfolios.schemas.positions import RoundedPercent, RoundedValue


class AccountPositionHolding(BaseModel):
    """What one portfolio holds of the asset."""

    portfolio_id: int
    portfolio_name: str
    quantity: DecimalNumber
    market_value: RoundedValue
    cost_basis: RoundedValue
    unrealized_pnl: RoundedValue


class AccountPositionResponse(BaseModel):
    """One asset over all the owner's portfolios."""

    asset_id: int
    asset: AssetDetailResponse
    quantity: DecimalNumber
    market_value: RoundedValue
    cost_basis: RoundedValue
    unrealized_pnl: RoundedValue
    return_pct: RoundedPercent
    weight_pct: RoundedPercent
    holdings: list[AccountPositionHolding]


class AccountPositionsResponse(BaseModel):
    """The owner's whole account at current prices and rates (read model,
    ADR-0003). `positions` is largest value first."""

    currency: str
    cash_balance: RoundedValue
    positions_value: RoundedValue
    total_value: RoundedValue
    total_deposited: RoundedValue
    total_profit_loss: RoundedValue
    realized_profit: RoundedValue
    positions: list[AccountPositionResponse]

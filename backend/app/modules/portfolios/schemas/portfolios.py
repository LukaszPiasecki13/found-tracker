"""Pydantic schemas for portfolios."""

from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field

from app.core.schemas import DecimalNumber
from app.modules.assets.schemas.currencies import CurrencyResponse
from app.modules.portfolios.schemas.positions import (
    PositionResponse,
    RoundedFees,
    RoundedPercent,
    RoundedValue,
)

# Earliest accepted start date; far earlier ones overflow the UTC conversion.
MIN_START_DATE = date(1900, 1, 1)

# --- Requests ---


class PortfolioListQuery(BaseModel):
    """Query parameters of `GET /portfolios/`."""

    name: str | None = None


class PortfolioCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=100)
    base_currency_id: int = Field(gt=0)
    start_date: date | None = Field(default=None, ge=MIN_START_DATE)


class PortfolioUpdateRequest(BaseModel):
    """Same body for PUT and PATCH. An explicit `null` means "leave as is" for
    every field, so a start date, once set, cannot be cleared."""

    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=100)
    base_currency_id: int | None = Field(default=None, gt=0)
    start_date: date | None = Field(default=None, ge=MIN_START_DATE)


# --- Responses ---


class PortfolioResponse(BaseModel):
    """A stored portfolio (create/update)."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    owner_id: int
    name: str
    base_currency: CurrencyResponse
    cash_balance: DecimalNumber
    total_deposited: DecimalNumber
    is_active: bool
    start_date: date | None = None
    created_at: datetime | None = None


class PortfolioSummaryResponse(PortfolioResponse):
    """A portfolio valued at current prices (read model, ADR-0003).

    Positions value, total value and profit are `null` with `rate_missing` set
    when any position lacks a currency rate: a partial sum would silently
    understate the portfolio. `total_fees` never needs a rate.

    `realized_pnl` is the profit already made on sold shares, in the portfolio's
    currency (FIFO lots, business ADR-0002); `0` when nothing was sold.

    `total_return_pct` is the cumulative time-weighted return since the first
    operation (ADR-0004), `return_method` names how it was computed; both are
    `null` when it cannot be told (no history of closes, no current valuation).
    `return_pending` says the return is `null` only for now: an asset's price
    history is being fetched in the background (ADR-0024) - read it again soon.
    """

    positions_value: RoundedValue | None
    total_value: RoundedValue | None
    total_profit_loss: RoundedValue | None
    total_return_pct: RoundedPercent | None
    return_method: str | None = None
    return_pending: bool = False
    total_fees: RoundedFees
    realized_pnl: RoundedValue = Decimal(0)
    rate_missing: bool = False


class PortfolioDetailResponse(PortfolioSummaryResponse):
    """A valued portfolio with its valued positions."""

    positions: list[PositionResponse]
    updated_at: datetime | None = None

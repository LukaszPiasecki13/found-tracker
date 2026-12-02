"""Positions of the whole account: one row per asset over all the owner's portfolios.

Every portfolio is valued by `PortfolioValuator` at the stored prices and rates, in
its own currency, exactly as `PositionService` does; its figures are then converted
to the account currency at the current rate and added up per asset. The cost of a
holding stays the one its own portfolio's FIFO lots left (business ADR-0002), so the
asset's row is a sum, never a shared queue. A portfolio or position without a rate
fails the whole view (`RATE_MISSING`) rather than understating it. A pure read: no
lock, no commit.
"""

from collections.abc import Sequence
from dataclasses import dataclass, field
from decimal import Decimal

from app.modules.assets.exceptions import CurrencyNotFoundError
from app.modules.assets.models import Asset, Currency
from app.modules.assets.schemas.assets import AssetDetailResponse
from app.modules.assets.services.currencies import CurrencyService
from app.modules.portfolios.domain import FxMap, PortfolioValuator
from app.modules.portfolios.exceptions import RateMissingError
from app.modules.portfolios.models import Portfolio
from app.modules.portfolios.repositories.lots import LotRepository
from app.modules.portfolios.repositories.portfolios import PortfolioRepository
from app.modules.portfolios.schemas.account_positions import (
    AccountPositionHolding,
    AccountPositionResponse,
    AccountPositionsResponse,
)
from app.modules.portfolios.services.account_metrics import ACCOUNT_FALLBACK_CURRENCY
from app.modules.portfolios.services.fx import FxMapBuilder

_ZERO = Decimal(0)
_ONE = Decimal(1)
_HUNDRED = Decimal(100)


@dataclass
class _Merged:
    """One asset while the portfolios are being added up."""

    asset: Asset
    quantity: Decimal = _ZERO
    market_value: Decimal = _ZERO
    cost_basis: Decimal = _ZERO
    holdings: list[AccountPositionHolding] = field(default_factory=list)


class AccountPositionService:
    """Read model of the account's merged positions (ADR-0003: a DTO)."""

    def __init__(
        self,
        portfolio_repo: PortfolioRepository,
        lots: LotRepository,
        valuator: PortfolioValuator,
        fx_map_builder: FxMapBuilder,
        currencies: CurrencyService,
    ) -> None:
        self._portfolios = portfolio_repo
        self._lots = lots
        self._valuator = valuator
        self._fx = fx_map_builder
        self._currencies = currencies

    def account_positions(
        self, owner_id: int, base_currency_id: int | None
    ) -> AccountPositionsResponse:
        """Raises RateMissingError when a portfolio's currency or a position's has
        no rate to the account currency, CurrencyNotFoundError when there is no
        account currency to fall back to (PLN)."""
        currencies = self._currencies.list_currencies()
        account = self._account_currency(currencies, base_currency_id)
        portfolios = self._portfolios.list_by_owner(owner_id)
        fx_rates = self._fx.build_from(
            currencies,
            {account.id, *(portfolio.base_currency_id for portfolio in portfolios)},
        )
        realized = self._lots.realized_profit_by_portfolio(
            [portfolio.id for portfolio in portfolios]
        )

        merged: dict[int, _Merged] = {}
        cash = positions_value = deposited = realized_total = _ZERO
        for portfolio in portfolios:
            rate = _rate(portfolio.base_currency_id, account.id, fx_rates)
            cash += portfolio.cash_balance * rate
            deposited += portfolio.total_deposited * rate
            realized_total += realized.get(portfolio.id, _ZERO) * rate
            positions_value += self._add_positions(portfolio, rate, fx_rates, merged)

        total_value = cash + positions_value
        rows = sorted(merged.values(), key=lambda row: -row.market_value)
        return AccountPositionsResponse(
            currency=account.code,
            cash_balance=cash,
            positions_value=positions_value,
            total_value=total_value,
            total_deposited=deposited,
            total_profit_loss=total_value - deposited,
            realized_profit=realized_total,
            positions=[_response(row, total_value) for row in rows],
        )

    def _add_positions(
        self,
        portfolio: Portfolio,
        rate: Decimal,
        fx_rates: FxMap,
        merged: dict[int, _Merged],
    ) -> Decimal:
        """Add the portfolio's positions to `merged`, returning their value in the
        account currency."""
        holdings = portfolio.positions
        valuation = self._valuator.value(portfolio, holdings, fx_rates)
        total = _ZERO
        for holding, valued in zip(holdings, valuation.positions, strict=True):
            if valued.market_value is None:
                raise RateMissingError
            value = valued.market_value * rate
            cost = valued.cost_basis_in_portfolio_currency * rate
            row = merged.setdefault(holding.asset_id, _Merged(holding.asset))
            row.quantity += holding.quantity
            row.market_value += value
            row.cost_basis += cost
            row.holdings.append(
                AccountPositionHolding(
                    portfolio_id=portfolio.id,
                    portfolio_name=portfolio.name,
                    quantity=holding.quantity,
                    market_value=value,
                    cost_basis=cost,
                    unrealized_pnl=value - cost,
                )
            )
            total += value
        return total

    @staticmethod
    def _account_currency(
        currencies: Sequence[Currency], base_currency_id: int | None
    ) -> Currency:
        """The user's currency, PLN when it is unset or no longer exists."""
        by_id = {currency.id: currency for currency in currencies}
        if base_currency_id is not None and base_currency_id in by_id:
            return by_id[base_currency_id]
        for currency in currencies:
            if currency.code == ACCOUNT_FALLBACK_CURRENCY:
                return currency
        raise CurrencyNotFoundError


def _rate(source_id: int, account_id: int, fx_rates: FxMap) -> Decimal:
    """The rate into the account currency; identity needs none."""
    if source_id == account_id:
        return _ONE
    rate = fx_rates.get((source_id, account_id))
    if rate is None:
        raise RateMissingError
    return rate


def _response(row: _Merged, total_value: Decimal) -> AccountPositionResponse:
    unrealized = row.market_value - row.cost_basis
    return AccountPositionResponse(
        asset_id=row.asset.id,
        asset=AssetDetailResponse.model_validate(row.asset),
        quantity=row.quantity,
        market_value=row.market_value,
        cost_basis=row.cost_basis,
        unrealized_pnl=unrealized,
        return_pct=unrealized / row.cost_basis * _HUNDRED if row.cost_basis else _ZERO,
        weight_pct=row.market_value / total_value * _HUNDRED if total_value else _ZERO,
        holdings=row.holdings,
    )

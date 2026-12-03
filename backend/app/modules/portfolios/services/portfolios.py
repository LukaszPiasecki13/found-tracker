"""Portfolio management: CRUD scoped to the owner, and the valued read models
(summary list, detail with positions)."""

from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy.exc import IntegrityError

from app.core.entities import apply_changes
from app.modules.assets.services.currencies import CurrencyService
from app.modules.portfolios.domain import (
    PortfolioValuation,
    PortfolioValuator,
)
from app.modules.portfolios.exceptions import (
    PortfolioAlreadyExistsError,
    PortfolioCurrencyLockedError,
    PortfolioStartDateLockedError,
    UnknownCurrencyError,
)
from app.modules.portfolios.models import Portfolio
from app.modules.portfolios.repositories.lots import LotRepository
from app.modules.portfolios.repositories.portfolios import PortfolioRepository
from app.modules.portfolios.schemas.portfolios import (
    PortfolioCreateRequest,
    PortfolioDetailResponse,
    PortfolioResponse,
    PortfolioSummaryResponse,
    PortfolioUpdateRequest,
)
from app.modules.portfolios.services.fx import FxMapBuilder
from app.modules.portfolios.services.mappers import position_response
from app.modules.portfolios.services.snapshots import SnapshotService, TwrResult


def _summary_fields(
    portfolio: Portfolio,
    valuation: PortfolioValuation,
    twr: TwrResult | None,
    realized_pnl: Decimal,
) -> dict[str, Any]:
    return {
        **dict(PortfolioResponse.model_validate(portfolio)),
        "positions_value": valuation.positions_value,
        "total_value": valuation.total_value,
        "total_profit_loss": valuation.total_profit_loss,
        "total_return_pct": twr.pct if twr is not None else None,
        "return_method": twr.method if twr is not None and not twr.pending else None,
        "return_pending": twr is not None and twr.pending,
        "total_fees": valuation.total_fees,
        "realized_pnl": realized_pnl,
        "rate_missing": valuation.rate_missing,
    }


class PortfolioService:
    """Portfolios of one owner; another owner's portfolio is reported as not
    found (404), never as forbidden. Names are unique per owner.

    The read models value positions at the asset prices and currency rates
    stored in `assets` (refreshing them is `PositionService`'s job); a position
    whose currency has no rate is reported as `rate_missing`, not valued. Their
    return is the time-weighted one (ADR-0004) from `SnapshotService`; `null`
    when it cannot be computed.
    """

    def __init__(
        self,
        portfolio_repo: PortfolioRepository,
        currency_service: CurrencyService,
        valuator: PortfolioValuator,
        fx_map_builder: FxMapBuilder,
        snapshot_service: SnapshotService,
        lot_repo: LotRepository,
    ) -> None:
        self._repo = portfolio_repo
        self._lots = lot_repo
        self._currencies = currency_service
        self._valuator = valuator
        self._fx = fx_map_builder
        self._snapshots = snapshot_service

    # --- Reads ---

    def get_owned(self, portfolio_id: int, owner_id: int) -> Portfolio:
        """Raises PortfolioNotFoundError."""
        return self._repo.get_owned(portfolio_id, owner_id)

    def get_owned_by_name(self, owner_id: int, name: str) -> Portfolio:
        """Raises PortfolioNotFoundError."""
        return self._repo.get_by_owner_and_name(owner_id, name)

    def list_summaries(
        self, owner_id: int, name: str | None = None
    ) -> list[PortfolioSummaryResponse]:
        """The owner's valued portfolios, newest first; `name` filters."""
        portfolios = self._repo.list_by_owner(owner_id, name=name)
        fx_rates = (
            self._fx.build({portfolio.base_currency_id for portfolio in portfolios})
            if portfolios
            else {}
        )
        realized = self._lots.realized_profit_by_portfolio(
            [portfolio.id for portfolio in portfolios]
        )
        valuations = [
            self._valuator.value(portfolio, portfolio.positions, fx_rates)
            for portfolio in portfolios
        ]
        returns = (
            self._snapshots.twr_many(
                [
                    (portfolio, valuation.total_value)
                    for portfolio, valuation in zip(portfolios, valuations, strict=True)
                ]
            )
            if portfolios
            else {}
        )
        return [
            PortfolioSummaryResponse(
                **_summary_fields(
                    portfolio,
                    valuation,
                    returns[portfolio.id],
                    realized.get(portfolio.id, Decimal(0)),
                )
            )
            for portfolio, valuation in zip(portfolios, valuations, strict=True)
        ]

    def get_detail(self, portfolio_id: int, owner_id: int) -> PortfolioDetailResponse:
        """One valued portfolio with its valued positions (weights relative to
        the total value, cash included). Raises PortfolioNotFoundError."""
        portfolio = self._repo.get_owned(portfolio_id, owner_id)
        positions = list(portfolio.positions)
        fx_rates = self._fx.build([portfolio.base_currency_id])
        valuation = self._valuator.value(portfolio, positions, fx_rates)
        twr = self._snapshots.twr(portfolio, valuation.total_value)
        realized = self._lots.realized_profit_by_portfolio([portfolio.id])
        return PortfolioDetailResponse(
            **_summary_fields(
                portfolio, valuation, twr, realized.get(portfolio.id, Decimal(0))
            ),
            positions=[
                position_response(position, position_valuation)
                for position, position_valuation in zip(
                    positions, valuation.positions, strict=True
                )
            ],
            updated_at=portfolio.updated_at,
        )

    # --- Writes (own transaction) ---

    def create(self, data: PortfolioCreateRequest, owner_id: int) -> Portfolio:
        """An empty portfolio. Raises PortfolioAlreadyExistsError,
        UnknownCurrencyError."""
        try:
            with self._repo.transaction():
                if self._repo.find_by_owner_and_name(owner_id, data.name):
                    raise PortfolioAlreadyExistsError
                self._require_currency(data.base_currency_id)
                return self._repo.create(
                    owner_id=owner_id,
                    name=data.name,
                    base_currency_id=data.base_currency_id,
                    start_date=data.start_date,
                )
        except IntegrityError as err:
            self._raise_if_name_taken(owner_id, data.name, err)
            raise

    def update(
        self, portfolio_id: int, data: PortfolioUpdateRequest, owner_id: int
    ) -> Portfolio:
        """Set the given, non-null fields. Raises PortfolioNotFoundError,
        PortfolioAlreadyExistsError, UnknownCurrencyError,
        PortfolioCurrencyLockedError, PortfolioStartDateLockedError."""
        values = data.model_dump(exclude_unset=True, exclude_none=True)
        try:
            with self._repo.transaction():
                if "start_date" in values:
                    # Serialize with writers of operations: one recorded after
                    # the check would slip in before the date moves.
                    self._repo.lock_owned(portfolio_id, owner_id)
                portfolio = self._repo.get_owned(portfolio_id, owner_id)
                if "name" in values:
                    duplicate = self._repo.find_by_owner_and_name(
                        owner_id, values["name"]
                    )
                    if duplicate is not None and duplicate.id != portfolio.id:
                        raise PortfolioAlreadyExistsError
                if "base_currency_id" in values:
                    self._change_base_currency(portfolio, values["base_currency_id"])
                if "start_date" in values:
                    self._change_start_date(portfolio, values["start_date"])
                apply_changes(portfolio, values)
                return self._repo.update(portfolio)
        except IntegrityError as err:
            if "name" in values:
                self._raise_if_name_taken(
                    owner_id, values["name"], err, other_than=portfolio_id
                )
            raise

    def delete(self, portfolio_id: int, owner_id: int) -> None:
        """Delete a portfolio with its positions and operations. Raises
        PortfolioNotFoundError."""
        with self._repo.transaction():
            self._repo.delete(self._repo.get_owned(portfolio_id, owner_id))

    # --- Helpers ---

    def _change_base_currency(self, portfolio: Portfolio, currency_id: int) -> None:
        """The stored amounts are in the base currency and are not converted, so
        it may only change while the portfolio has no operations."""
        self._require_currency(currency_id)
        if currency_id != portfolio.base_currency_id and self._repo.has_operations(
            portfolio.id
        ):
            raise PortfolioCurrencyLockedError

    def _change_start_date(self, portfolio: Portfolio, start_date: date) -> None:
        """Operations already recorded were not checked against a new date, so it
        may only change while the portfolio has none; the same date is no change."""
        if start_date != portfolio.start_date and self._repo.has_operations(
            portfolio.id
        ):
            raise PortfolioStartDateLockedError

    def _require_currency(self, currency_id: int) -> None:
        if self._currencies.find_by_id(currency_id) is None:
            raise UnknownCurrencyError

    def _raise_if_name_taken(
        self,
        owner_id: int,
        name: str,
        err: IntegrityError,
        *,
        other_than: int | None = None,
    ) -> None:
        """After a failed commit: a concurrent writer took the name first."""
        existing = self._repo.find_by_owner_and_name(owner_id, name)
        if existing is not None and existing.id != other_than:
            raise PortfolioAlreadyExistsError from err

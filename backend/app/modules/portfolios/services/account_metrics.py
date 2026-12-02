"""Account vectors: the portfolios' vectors added up in the account currency (DEC-01,
DEC-03, DEC-05).

Where the numbers come from (ADR-0025): when every portfolio's stored daily rows are
current, the sums are made of them (`StoredVectors`, converted with the stored rates
of `stored_rates.py`), and only `asset_classes`, which the stored series cannot
give, is computed by `VectorCalculator`. When any portfolio's rows cannot serve the
request, every portfolio is valued by the same `VectorCalculator` as its own chart.
The return indices of portfolios are not added up (DEC-06).

The account currency is the owner's `base_currency` (DEC-08); a user without one
gets `ACCOUNT_FALLBACK_CURRENCY`.
"""

from collections.abc import Sequence
from datetime import datetime
from typing import Any

import numpy as np

from app.modules.assets.services.currencies import CurrencyService
from app.modules.assets.services.fx_rates import FxRateService
from app.modules.assets.services.market_data import MarketDataService
from app.modules.assets.services.prices import PriceService
from app.modules.portfolios.domain import OperationType
from app.modules.portfolios.models import Operation
from app.modules.portfolios.repositories.operations import OperationRepository
from app.modules.portfolios.repositories.portfolios import PortfolioRepository
from app.modules.portfolios.schemas.metrics import (
    AccountVectorsQuery,
    PortfolioVectorsResponse,
)
from app.modules.portfolios.services.account_parts import (
    AccountParts,
    add,
    in_account_currency,
)
from app.modules.portfolios.services.market_reads import (
    CachedFxRates,
    CachedMarketData,
    CachedPrices,
)
from app.modules.portfolios.services.metrics import VectorsOutcome
from app.modules.portfolios.services.operation_flows import asset_of
from app.modules.portfolios.services.performance import drawdown, twr_index, xirr
from app.modules.portfolios.services.series import Vector, closes_window
from app.modules.portfolios.services.stored_rates import stored_rate_vector
from app.modules.portfolios.services.stored_series import StoredSeriesReader
from app.modules.portfolios.services.stored_vectors import StoredSeriesUnavailable
from app.modules.portfolios.services.vector_requests import (
    as_json_value,
    requested_vectors,
    validated_range,
)
from app.modules.portfolios.services.vectors import VectorCalculator

ACCOUNT_FALLBACK_CURRENCY = "PLN"
# The account's vectors: every portfolio vector except the per-ticker `assets`
# (DEC-05). `pocket_value_vector` is the frontend's historical name of the value.
ACCOUNT_VECTOR_KEYS = (
    "asset_classes",
    "net_deposits_vector",
    "transaction_cost_vector",
    "dividend_income_vector",
    "free_cash_vector",
    "profit_vector",
    "portfolio_value_vector",
    "pocket_value_vector",
    "twr_index_vector",
    "drawdown_vector",
    "xirr_vector",
)
# Derived from the summed value and net deposits, not summed over the portfolios: the
# return indices of portfolios are not additive (DEC-06).
_DERIVED_KEYS = ("twr_index_vector", "drawdown_vector", "xirr_vector")
_SUMMED_KEYS = tuple(key for key in ACCOUNT_VECTOR_KEYS if key not in _DERIVED_KEYS)


def _by_portfolio(operations: Sequence[Operation]) -> dict[int, list[Operation]]:
    groups: dict[int, list[Operation]] = {}
    for operation in operations:
        groups.setdefault(operation.portfolio_id, []).append(operation)
    return groups


class AccountMetricsService:
    """Read model of the account vectors (ADR-0003: a DTO, no entity behind it)."""

    def __init__(
        self,
        operation_repo: OperationRepository,
        currencies: CurrencyService,
        market_data: MarketDataService,
        prices: PriceService,
        fx_rates: FxRateService,
        portfolio_repo: PortfolioRepository | None = None,
        reader: StoredSeriesReader | None = None,
    ) -> None:
        self._operation_repo = operation_repo
        self._currencies = currencies
        self._market_data = market_data
        self._prices = prices
        self._fx_rates = fx_rates
        self._portfolio_repo = portfolio_repo
        self._reader = reader

    def account_vectors(
        self, owner_id: int, query: AccountVectorsQuery, base_currency_id: int | None
    ) -> VectorsOutcome:
        """`date` plus the requested vectors (all account vectors when none are named)
        summed over all the owner's portfolios, in the account currency; `{}` when
        there are no operations. Errors are those of `MetricsService.portfolio_vectors`
        plus whatever the rate lookup raises (RATE_MISSING, CURRENCY_NOT_FOUND)."""
        stored = self._reader is not None and self._portfolio_repo is not None
        if stored:
            if not self._operation_repo.owner_has_operations(owner_id):
                return VectorsOutcome(PortfolioVectorsResponse({}))
            operations = None
        else:
            operations = self._operation_repo.list_by_owner(owner_id)
            if not operations:
                return VectorsOutcome(PortfolioVectorsResponse({}))

        requested = requested_vectors(query.vectors)
        start, end = validated_range(query.start_date, query.end_date, query.interval)
        currency = self._account_currency(base_currency_id)
        wanted = requested or ACCOUNT_VECTOR_KEYS
        names = [key for key in wanted if key in ACCOUNT_VECTOR_KEYS]

        needs_rebuild = False
        if stored:
            try:
                totals, dates = self._stored_totals(
                    owner_id, start, end, currency, "asset_classes" in names
                )
                return VectorsOutcome(self._respond(totals, dates, names))
            except StoredSeriesUnavailable as unavailable:
                needs_rebuild = unavailable.repairable
        if operations is None:
            operations = self._operation_repo.list_by_owner(owner_id)
        totals, dates = self._calculated_totals(operations, start, end, currency)
        return VectorsOutcome(self._respond(totals, dates, names), needs_rebuild)

    def _stored_totals(
        self,
        owner_id: int,
        start: datetime,
        end: datetime,
        currency: str,
        classes: bool,
    ) -> tuple[dict[str, Vector | dict[str, Vector]], list[datetime]]:
        """The sums from the stored series; raises StoredSeriesUnavailable."""
        assert self._reader is not None and self._portfolio_repo is not None
        portfolios = self._portfolio_repo.list_for_series(owner_id)
        vectors = self._reader.read(portfolios, start, end)
        by_class = self._class_values(owner_id, start, end) if classes else {}
        totals: dict[str, Vector | dict[str, Vector]] = {}
        dates: list[datetime] = []
        for portfolio_id, stored in vectors.items():
            rate = stored_rate_vector(
                self._fx_rates, stored.base_currency, currency, start, stored.length
            )
            dates = stored.dates()
            parts = in_account_currency(
                stored, rate, by_class.get(portfolio_id) if classes else None
            )
            self._add_parts(totals, parts)
        return totals, dates

    def _class_values(
        self, owner_id: int, start: datetime, end: datetime
    ) -> dict[int, dict[str, Vector]]:
        """Each portfolio's value by asset class, in its own currency, from the
        calculator - the one thing the stored series cannot tell."""
        operations = self._operation_repo.list_by_owner(owner_id)
        prices, fx_rates, market_data = self._caches()
        _prefetch(prices, operations, start, end)
        return {
            portfolio_id: VectorCalculator(
                portfolio_operations, start, end, market_data, prices, fx_rates
            ).asset_classes()
            for portfolio_id, portfolio_operations in _by_portfolio(operations).items()
        }

    def _calculated_totals(
        self, operations: list[Operation], start: datetime, end: datetime, currency: str
    ) -> tuple[dict[str, Vector | dict[str, Vector]], list[datetime]]:
        """The sums from one `VectorCalculator` per portfolio."""
        # One set of read caches for the whole request: a ticker or a currency pair
        # held in several portfolios is read once, whichever portfolio asks first.
        prices, fx_rates, market_data = self._caches()
        _prefetch(prices, operations, start, end)
        totals: dict[str, Vector | dict[str, Vector]] = {}
        dates: list[datetime] = []
        for portfolio_operations in _by_portfolio(operations).values():
            calculator = VectorCalculator(
                portfolio_operations, start, end, market_data, prices, fx_rates
            )
            dates = calculator.dates()
            rate = calculator.rate_vector(calculator.base_currency, currency)
            parts = in_account_currency(calculator, rate, calculator.asset_classes())
            self._add_parts(totals, parts)
        return totals, dates

    def _caches(self) -> tuple[CachedPrices, CachedFxRates, CachedMarketData]:
        prices = CachedPrices(self._prices)
        fx_rates = CachedFxRates(self._fx_rates)
        return prices, fx_rates, CachedMarketData(self._market_data, prices, fx_rates)

    @staticmethod
    def _add_parts(
        totals: dict[str, Vector | dict[str, Vector]], parts: AccountParts
    ) -> None:
        for name in _SUMMED_KEYS:
            if name in parts:
                totals[name] = add(totals.get(name), parts[name])

    @staticmethod
    def _respond(
        totals: dict[str, Vector | dict[str, Vector]],
        dates: list[datetime],
        names: list[str],
    ) -> PortfolioVectorsResponse:
        value = totals["portfolio_value_vector"]
        net_deposits = totals["net_deposits_vector"]
        assert isinstance(value, np.ndarray) and isinstance(net_deposits, np.ndarray)
        index = twr_index(value, net_deposits)
        totals["twr_index_vector"] = index
        totals["drawdown_vector"] = drawdown(index)
        totals["xirr_vector"] = xirr(value, net_deposits)

        result: dict[str, Any] = {"date": dates}
        for name in names:
            result[name] = as_json_value(totals[name])
        return PortfolioVectorsResponse(result)

    def _account_currency(self, base_currency_id: int | None) -> str:
        if base_currency_id is None:
            return ACCOUNT_FALLBACK_CURRENCY
        currency = self._currencies.find_by_id(base_currency_id)
        return currency.code if currency is not None else ACCOUNT_FALLBACK_CURRENCY


def _prefetch(
    prices: CachedPrices,
    operations: Sequence[Operation],
    start: datetime,
    end: datetime,
) -> None:
    """The closes and the latest quote of every traded asset, in one query each,
    over the window the calculators read (`closes_window`)."""
    traded = {
        asset.id: asset
        for asset in (
            asset_of(operation)
            for operation in operations
            if operation.operation_type
            in (OperationType.BUY, OperationType.SELL, OperationType.SPLIT)
        )
    }
    if not traded:
        return
    first, last = closes_window(start.date(), end.date())
    prices.prefetch(list(traded), from_date=first, to_date=last)
    prices.prefetch_quotes(list(traded.values()))

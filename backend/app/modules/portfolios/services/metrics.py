"""Portfolio vectors: daily series of a portfolio's metrics for charts.

`MetricsService` resolves the request (the owner's operations, the vectors and
the range asked for) and serializes the result. Where the vectors come from
(ADR-0025): for a named portfolio whose stored daily rows are current, the keys the
stored series can answer (`STORED_VECTOR_KEYS`) are read from them with no
calculation and no provider call; the rest (`assets`, `asset_classes`,
`benchmarks`), and every request the stored rows cannot serve, go to
`VectorCalculator` (`vectors.py`), which holds the arithmetic and its rules.
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Any

from app.modules.assets.services.assets import AssetService
from app.modules.assets.services.fx_rates import FxRateService
from app.modules.assets.services.market_data import MarketDataService
from app.modules.assets.services.prices import PriceService
from app.modules.portfolios.exceptions import PortfolioNotFoundError
from app.modules.portfolios.models import Operation, Portfolio
from app.modules.portfolios.repositories.operations import OperationRepository
from app.modules.portfolios.repositories.portfolios import PortfolioRepository
from app.modules.portfolios.schemas.metrics import (
    PortfolioVectorsQuery,
    PortfolioVectorsResponse,
)
from app.modules.portfolios.services.stored_series import StoredSeriesReader
from app.modules.portfolios.services.stored_vectors import (
    STORED_VECTORS,
    StoredSeriesUnavailable,
    StoredVectors,
)
from app.modules.portfolios.services.vector_requests import (
    as_json_value,
    requested_vectors,
    validated_range,
)
from app.modules.portfolios.services.vectors import VECTORS, VectorCalculator


@dataclass(frozen=True, slots=True)
class VectorsOutcome:
    """A vectors response and whether the stored rows it could not use are worth a
    background rebuild (`StoredSeriesUnavailable.repairable`)."""

    response: PortfolioVectorsResponse
    needs_rebuild: bool = False


class MetricsService:
    """Read model of portfolio vectors (ADR-0003: a DTO, no entity behind it)."""

    def __init__(
        self,
        operation_repo: OperationRepository,
        market_data: MarketDataService,
        prices: PriceService,
        fx_rates: FxRateService,
        asset_service: AssetService | None = None,
        portfolio_repo: PortfolioRepository | None = None,
        reader: StoredSeriesReader | None = None,
    ) -> None:
        self._operation_repo = operation_repo
        self._market_data = market_data
        self._prices = prices
        self._fx_rates = fx_rates
        self._asset_service = asset_service
        self._portfolio_repo = portfolio_repo
        self._reader = reader

    def portfolio_vectors(
        self, owner_id: int, query: PortfolioVectorsQuery
    ) -> VectorsOutcome:
        """`date` plus the requested vectors (all when none are named) of the
        owner's portfolio `query.portfolio_name` (all portfolios when absent);
        `{}` when there are no operations.

        Raises PortfolioNotFoundError (a name that is not the owner's portfolio -
        also another owner's), InvalidVectorsError, InvalidDateError,
        InvalidDateRangeError (also for a range over `MAX_RANGE_DAYS`),
        UnsupportedIntervalError, PriceDataMissingError, MarketDataUnavailableError.
        """
        portfolio = self._named_portfolio(owner_id, query)
        operations: list[Operation] | None = None
        if portfolio is not None:
            assert self._portfolio_repo is not None
            if not self._portfolio_repo.has_operations(portfolio.id):
                return VectorsOutcome(PortfolioVectorsResponse({}))
        else:
            operations = self._operation_repo.list_by_owner(
                owner_id, portfolio_name=query.portfolio_name
            )
            if not operations:
                return VectorsOutcome(PortfolioVectorsResponse({}))
        requested = requested_vectors(query.vectors)
        start, end = validated_range(query.start_date, query.end_date, query.interval)
        keys = [
            key
            for key in (requested or list(VECTORS))
            if isinstance(key, str) and key in VECTORS
        ]
        stored: StoredVectors | None = None
        needs_rebuild = False
        if portfolio is not None and self._reader is not None:
            try:
                stored = self._reader.read([portfolio], start, end)[portfolio.id]
            except StoredSeriesUnavailable as unavailable:
                needs_rebuild = unavailable.repairable
        result: dict[str, Any] = {}
        calculator: VectorCalculator | None = None
        for key in keys:
            if stored is not None and key in STORED_VECTORS:
                result[key] = as_json_value(STORED_VECTORS[key](stored))
                continue
            if calculator is None:
                calculator = self._calculator(owner_id, query, start, end, operations)
            result[key] = as_json_value(VECTORS[key](calculator))
        dates = stored.dates() if stored is not None else None
        if dates is None:
            calculator = calculator or self._calculator(
                owner_id, query, start, end, operations
            )
            dates = calculator.dates()
        return VectorsOutcome(
            PortfolioVectorsResponse({"date": dates, **result}), needs_rebuild
        )

    def _named_portfolio(
        self, owner_id: int, query: PortfolioVectorsQuery
    ) -> Portfolio | None:
        """The owner's portfolio named in the query (PortfolioNotFoundError when
        it is not theirs); `None` without a name, or without a portfolio
        repository (the calculator alone answers then)."""
        if not query.portfolio_name or self._portfolio_repo is None:
            return None
        found = self._portfolio_repo.list_for_series(owner_id, query.portfolio_name)
        if not found:
            raise PortfolioNotFoundError
        return found[0]

    def _calculator(
        self,
        owner_id: int,
        query: PortfolioVectorsQuery,
        start: datetime,
        end: datetime,
        operations: list[Operation] | None,
    ) -> VectorCalculator:
        if operations is None:
            operations = self._operation_repo.list_by_owner(
                owner_id, portfolio_name=query.portfolio_name
            )
        return VectorCalculator(
            operations,
            start,
            end,
            self._market_data,
            self._prices,
            self._fx_rates,
            asset_service=self._asset_service,
            benchmarks_json=query.benchmarks,
        )

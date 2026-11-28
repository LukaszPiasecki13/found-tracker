"""Portfolio vectors: daily series of a portfolio's metrics for charts.

`MetricsService` resolves the request (the owner's operations, the vectors and
the range asked for) and serializes the result; the arithmetic and its rules
live in `vectors.py` (`VectorCalculator`).
"""

from typing import Any

from app.modules.assets.services.assets import AssetService
from app.modules.assets.services.fx_rates import FxRateService
from app.modules.assets.services.market_data import MarketDataService
from app.modules.assets.services.prices import PriceService
from app.modules.portfolios.repositories.operations import OperationRepository
from app.modules.portfolios.schemas.metrics import (
    PortfolioVectorsQuery,
    PortfolioVectorsResponse,
)
from app.modules.portfolios.services.vector_requests import (
    as_json_value,
    requested_vectors,
    validated_range,
)
from app.modules.portfolios.services.vectors import VECTORS, VectorCalculator


class MetricsService:
    """Read model of portfolio vectors (ADR-0003: a DTO, no entity behind it)."""

    def __init__(
        self,
        operation_repo: OperationRepository,
        market_data: MarketDataService,
        prices: PriceService,
        fx_rates: FxRateService,
        asset_service: AssetService | None = None,
    ) -> None:
        self._operation_repo = operation_repo
        self._market_data = market_data
        self._prices = prices
        self._fx_rates = fx_rates
        self._asset_service = asset_service

    def portfolio_vectors(
        self, owner_id: int, query: PortfolioVectorsQuery
    ) -> PortfolioVectorsResponse:
        """`date` plus the requested vectors (all when none are named) of the
        owner's portfolio `query.portfolio_name` (all portfolios when absent);
        `{}` when there are no operations.

        Raises InvalidVectorsError, InvalidDateError, InvalidDateRangeError
        (also for a range over `MAX_RANGE_DAYS`), UnsupportedIntervalError,
        PriceDataMissingError, MarketDataUnavailableError.
        """
        operations = self._operation_repo.list_by_owner(
            owner_id, portfolio_name=query.portfolio_name
        )
        if not operations:
            return PortfolioVectorsResponse({})

        requested = requested_vectors(query.vectors)
        start, end = validated_range(query.start_date, query.end_date, query.interval)

        calculator = VectorCalculator(
            operations,
            start,
            end,
            self._market_data,
            self._prices,
            self._fx_rates,
            asset_service=self._asset_service,
            benchmarks_json=query.benchmarks,
        )
        result: dict[str, Any] = {"date": calculator.dates()}
        for key in requested or list(VECTORS):
            if not isinstance(key, str) or key not in VECTORS:
                continue
            result[key] = as_json_value(VECTORS[key](calculator))
        return PortfolioVectorsResponse(result)

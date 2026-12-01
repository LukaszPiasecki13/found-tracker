"""Benchmark vectors (ADR-0023): index assets normalized to 1.0 at the range
start and converted to the portfolio's base currency, to draw next to it."""

import json
import logging
from collections.abc import Callable
from datetime import date, timedelta

import numpy as np

from app.core.market_data import MarketDataUnavailableError
from app.modules.assets.constants import BENCHMARK_KEYS, INDEX_ASSET_TYPE
from app.modules.assets.exceptions import RateMissingError
from app.modules.assets.models.assets import Asset
from app.modules.assets.services.assets import AssetService
from app.modules.portfolios.exceptions import (
    PriceDataMissingError,
)
from app.modules.portfolios.exceptions import (
    RateMissingError as PortfolioRateMissingError,
)
from app.modules.portfolios.services.market_reads import PriceReads
from app.modules.portfolios.services.series import (
    LOOKBACK_DAYS,
    Vector,
    carried_into,
    filled_series,
    reaches,
)

logger = logging.getLogger(__name__)

type Backfill = Callable[[Asset, date, date], None]


def requested_benchmarks(raw: str | None) -> list[str]:
    """The benchmark names of a request (a JSON list); anything unreadable or
    unknown is ignored - a missing benchmark never fails the chart."""
    if not raw:
        return []
    try:
        requested = json.loads(raw)
    except json.JSONDecodeError:
        return []
    if not isinstance(requested, list):
        return []
    return [key for key in requested if isinstance(key, str) and key in BENCHMARK_KEYS]


def benchmark_vectors(
    raw_request: str | None,
    *,
    assets: AssetService,
    prices: PriceReads,
    start: date,
    end: date,
    length: int,
    rate_vector: Callable[[str], Vector],
    backfill: Backfill | None = None,
) -> dict[str, Vector]:
    """`name -> vector` of each requested benchmark (e.g. `{"sp500": [...]}`)
    over the `length` days from `start`. A benchmark without a stored index
    asset, without prices in the range or without a rate is skipped (logged).
    `backfill(asset, start, end)` stores the provider's closes when the stored
    history does not reach the range."""
    vectors: dict[str, Vector] = {}
    for key in requested_benchmarks(raw_request):
        ticker = BENCHMARK_KEYS[key]
        try:
            vector = _benchmark(
                ticker, assets, prices, (start, end, length), rate_vector, backfill
            )
        except PriceDataMissingError, RateMissingError, PortfolioRateMissingError:
            logger.warning(
                "Benchmark %s data unavailable for this range; skipping",
                ticker,
                exc_info=True,
            )
            continue
        if vector is not None:
            vectors[key] = vector
    return vectors


def _benchmark(
    ticker: str,
    assets: AssetService,
    prices: PriceReads,
    window: tuple[date, date, int],
    rate_vector: Callable[[str], Vector],
    backfill: Backfill | None,
) -> Vector | None:
    start, end, length = window
    # Through the assets service, never its repository (ADR-0006).
    asset = assets.find_by_ticker(ticker)
    if asset is None or asset.asset_type != INDEX_ASSET_TYPE:
        return None
    first = start - timedelta(days=LOOKBACK_DAYS)
    history = prices.series(asset.id, from_date=first, to_date=end)
    if backfill is not None and not reaches(
        (item.day for item in history.items), start, start
    ):
        try:
            backfill(asset, first, end + timedelta(days=1))
        except MarketDataUnavailableError:
            logger.warning("Benchmark %s history unavailable; using stored", ticker)
        else:
            history = prices.series(asset.id, from_date=first, to_date=end)
    stored_days = [item.day for item in history.items]
    if (
        not any(day >= start for day in stored_days)
        and carried_into(stored_days, start) is None
    ):
        logger.warning(
            "Benchmark %s has no price history for %s..%s; skipping",
            ticker,
            start,
            end,
        )
        return None
    closes = {item.day: item.close for item in history.items}
    values: list[float | None] = []
    for offset in range(length):
        value = closes.get(start + timedelta(days=offset))
        values.append(float(value) if value is not None else None)
    if values[0] is None:
        carried = carried_into(closes, start)
        if carried is not None:
            values[0] = float(closes[carried])
    filled = filled_series(values, ticker)
    if filled[0] == 0:
        logger.warning("Benchmark %s has a zero price at range start; skipping", ticker)
        return None
    normalized = np.array([value / filled[0] for value in filled], dtype=float)
    # The index in the portfolio's currency is `close * rate`; normalizing that product
    # (not the close alone) keeps day 0 at 1.0 whatever the rate on that day is.
    rates = rate_vector(asset.currency.code)
    if rates[0] == 0:
        logger.warning("Benchmark %s has a zero rate at range start; skipping", ticker)
        return None
    converted: Vector = normalized * rates / rates[0]
    return converted

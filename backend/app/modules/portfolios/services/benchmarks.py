"""Benchmark vectors (ADR-0023): index assets normalized to 1.0 at the range
start and converted to the portfolio's base currency, to draw next to it."""

import json
import logging
from collections.abc import Callable
from datetime import date, timedelta

import numpy as np

from app.modules.assets.constants import BENCHMARK_KEYS, INDEX_ASSET_TYPE
from app.modules.assets.exceptions import RateMissingError
from app.modules.assets.services.assets import AssetService
from app.modules.assets.services.prices import PriceService
from app.modules.portfolios.exceptions import PriceDataMissingError
from app.modules.portfolios.services.series import Vector, filled_series

logger = logging.getLogger(__name__)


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
    prices: PriceService,
    start: date,
    end: date,
    length: int,
    rate_vector: Callable[[str], Vector],
) -> dict[str, Vector]:
    """`name -> vector` of each requested benchmark (e.g. `{"sp500": [...]}`)
    over the `length` days from `start`. A benchmark without a stored index
    asset, without prices in the range or without a rate is skipped (logged)."""
    vectors: dict[str, Vector] = {}
    for key in requested_benchmarks(raw_request):
        ticker = BENCHMARK_KEYS[key]
        try:
            vector = _benchmark(ticker, assets, prices, start, end, length, rate_vector)
        except PriceDataMissingError, RateMissingError:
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
    prices: PriceService,
    start: date,
    end: date,
    length: int,
    rate_vector: Callable[[str], Vector],
) -> Vector | None:
    # Through the assets service, never its repository (ADR-0006).
    asset = assets.find_by_ticker(ticker)
    if asset is None or asset.asset_type != INDEX_ASSET_TYPE:
        return None
    history = prices.series(asset.id, from_date=start, to_date=end)
    if not history.items:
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
    filled = filled_series(values, ticker)
    if filled[0] == 0:
        logger.warning("Benchmark %s has a zero price at range start; skipping", ticker)
        return None
    normalized = np.array([value / filled[0] for value in filled], dtype=float)
    return normalized * rate_vector(asset.currency.code)

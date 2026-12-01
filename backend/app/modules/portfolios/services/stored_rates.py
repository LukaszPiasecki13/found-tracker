"""The daily rate between two currencies from the stored history alone - what the
account's charts convert a portfolio's series with when the series come from the
stored rows (ADR-0025). The provider is never asked: a pair with no stored rate
sends the request to the calculator, which backfills it (`StoredSeriesUnavailable`)."""

from datetime import datetime, timedelta

import numpy as np

from app.modules.portfolios.exceptions import PriceDataMissingError
from app.modules.portfolios.services.market_reads import FxReads
from app.modules.portfolios.services.operation_flows import daily_rates
from app.modules.portfolios.services.series import (
    LOOKBACK_DAYS,
    Vector,
    carried_into,
    filled_series,
    reaches,
)
from app.modules.portfolios.services.stored_vectors import StoredSeriesUnavailable


def stored_rate_vector(
    fx: FxReads, currency: str, target: str, start: datetime, length: int
) -> Vector:
    """Units of `target` per one unit of `currency` for each of `length` days from
    `start`, filled like `VectorCalculator.rate_vector` fills them (a gap takes the
    last rate before it, the first day the last stored one just before the range,
    leading gaps the first rate after them); 1 for the same currency. Raises
    StoredSeriesUnavailable (`account_rate_missing`) when the pair has no stored
    rate at all, or none observed since the range opens."""
    if currency == target:
        return np.ones(length, dtype=float)
    first = start.date()
    rows = fx.history(
        currency,
        target,
        from_date=first - timedelta(days=LOOKBACK_DAYS),
        to_date=first + timedelta(days=length - 1),
    )
    # Only observed rates say the history was fetched: today's synthetic rate the
    # daily refresh stores alone would be stretched over the whole range by the fill
    # (the calculator backfills first, `VectorCalculator._stored_rates`).
    solid = [row.rate_date for row in rows if not row.is_synthetic]
    if not reaches(solid, first, first):
        raise StoredSeriesUnavailable("account_rate_missing")
    history = daily_rates(rows)
    values: list[float | None] = []
    for offset in range(length):
        rate = history.get(first + timedelta(days=offset))
        values.append(float(rate) if rate is not None else None)
    if values[0] is None:
        carried = carried_into(history, first)
        if carried is not None:
            values[0] = float(history[carried])
    try:
        return np.array(filled_series(values, f"{currency}{target}"), dtype=float)
    except PriceDataMissingError as err:
        raise StoredSeriesUnavailable("account_rate_missing") from err

"""Chart series: the vector type and filling the days a series has no value for.

Floats only here (ADR-0010: chart data); money stays `Decimal` until a running
total is written into a vector."""

from collections.abc import Iterable
from datetime import date, timedelta

import numpy as np
from numpy.typing import NDArray

from app.modules.portfolios.exceptions import PriceDataMissingError

type Vector = NDArray[np.float64]


def filled_series(closes: list[float | None], label: str) -> list[float]:
    """Gaps filled forward, then the leading ones backward. Raises
    PriceDataMissingError (naming `label`) when there is no value at all."""
    filled: list[float | None] = []
    last: float | None = None
    for close in closes:
        if close is not None:
            last = close
        filled.append(last)
    first = next((close for close in filled if close is not None), None)
    if first is None:
        raise PriceDataMissingError(label)
    return [close if close is not None else first for close in filled]


# How far before a range start a close or rate is looked up, so a range that opens on a
# weekend or holiday starts from the last close before it, not the next one.
LOOKBACK_DAYS = 7


def closes_window(start: date, end: date) -> tuple[date, date]:
    """The days of stored closes a range `start..end` is read over: from the
    lookback before `start` to the day before `end` (a single-day range reads its
    own day). The one place that says it, so a prefetch and the reads that follow
    it ask for the same window."""
    return start - timedelta(days=LOOKBACK_DAYS), max(start, end - timedelta(days=1))


# A stored value this many days or fewer before a day still covers it (a weekend, a
# holiday); older ones are stale and never stretched over a range.
REACH_DAYS = 4


def reaches(stored: Iterable[date], day: date, start: date) -> bool:
    """Whether the stored days of a range opening at `start` cover `day` (its first
    needed day): the first stored one in the range is not later than `day`, or only a
    weekend or holiday later with a stored one before it to carry over. Days before
    `start` alone never cover a range, or a past day with no close would take today's
    price."""
    days = list(stored)
    in_range = [item for item in days if item >= start]
    if not in_range:
        return False
    first = min(in_range)
    if first <= day:
        return True
    before = [item for item in days if item <= day]
    return bool(before) and (first - max(before)).days <= REACH_DAYS


def carried_into(stored: Iterable[date], first_day: date) -> date | None:
    """The last stored day before `first_day` that still carries over it (within
    `REACH_DAYS`), or `None` when the last one is stale."""
    before = [item for item in stored if item < first_day]
    if not before:
        return None
    latest = max(before)
    return latest if (first_day - latest).days <= REACH_DAYS else None

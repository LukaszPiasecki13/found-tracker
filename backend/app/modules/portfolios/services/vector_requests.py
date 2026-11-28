"""Parsing and serializing a vectors request: the requested names (a JSON list),
the date range and interval, and the vectors as JSON numbers."""

import json
import math
from datetime import datetime
from typing import Any

from app.modules.portfolios.exceptions import (
    InvalidDateError,
    InvalidDateRangeError,
    InvalidVectorsError,
    UnsupportedIntervalError,
)
from app.modules.portfolios.services.series import Vector

SUPPORTED_INTERVAL = "1d"
_DATE_FORMAT = "%Y-%m-%d"
# Longest range of daily points one request may ask for (about ten years).
MAX_RANGE_DAYS = 3660


def requested_vectors(raw: str) -> list[Any]:
    try:
        requested = json.loads(raw)
    except json.JSONDecodeError as err:
        raise InvalidVectorsError from err
    if not isinstance(requested, list):
        raise InvalidVectorsError
    return requested


def parse_date(value: str | None) -> datetime:
    if not value:
        raise InvalidDateError
    try:
        return datetime.strptime(value, _DATE_FORMAT)
    except ValueError as err:
        raise InvalidDateError from err


def validated_range(
    start_date: str | None, end_date: str | None, interval: str
) -> tuple[datetime, datetime]:
    """Both dates of a request, checked: parsed, ordered, not over
    `MAX_RANGE_DAYS`, and the interval the only one supported."""
    start = parse_date(start_date)
    end = parse_date(end_date)
    if start > end or (end - start).days >= MAX_RANGE_DAYS:
        raise InvalidDateRangeError
    if interval != SUPPORTED_INTERVAL:
        raise UnsupportedIntervalError
    return start, end


def _json_series(series: Vector) -> list[float | None]:
    """A vector as JSON numbers; `NaN` (a value that is not defined) becomes `null`."""
    return [None if math.isnan(point) else point for point in series.tolist()]


def as_json_value(
    value: Vector | dict[str, Vector],
) -> list[float | None] | dict[str, Any]:
    if isinstance(value, dict):
        return {name: _json_series(series) for name, series in value.items()}
    return _json_series(value)

"""The chart vectors of a portfolio read from its stored series (ADR-0025).

`StoredVectors` has the shape of `VectorCalculator`'s vectors that the stored
series can give - the four running series as they are, the rest derived from them
by the same formulas and the same `performance.py` functions - so a reader can
hand either one to the code that serializes or sums vectors. What the stored
series cannot give (`assets`, `asset_classes`, `benchmarks`) stays with the
calculator.

Floats only here (ADR-0010: chart data); money is `Decimal` in the database and
becomes `float` when a row is turned into a point."""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta

import numpy as np

from app.modules.portfolios.services.performance import drawdown, twr_index, xirr
from app.modules.portfolios.services.series import Vector

# Request keys the stored series can answer; the rest of `VECTORS` needs the calculator.
STORED_VECTOR_KEYS: tuple[str, ...] = (
    "net_deposits_vector",
    "transaction_cost_vector",
    "profit_vector",
    "dividend_income_vector",
    "free_cash_vector",
    "pocket_value_vector",
    "portfolio_value_vector",
    "twr_index_vector",
    "drawdown_vector",
    "xirr_vector",
)


class StoredSeriesUnavailable(Exception):  # noqa: N818 - a signal, not a failure
    """The stored series cannot answer a request, so the calculator must.

    `reason` says whether a rebuild would help: `stale_rows` (marked, an older
    version, rows that do not reach yesterday, unread corrections) is repaired by
    the background rebuild; the others - `series_gap` (a held asset has no close
    or rate), `unfillable` (the rebuild found a gap the provider cannot fill),
    `missing_rate`, `missing_quote`, `account_rate_missing` - are not."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason

    @property
    def repairable(self) -> bool:
        return self.reason == "stale_rows"


@dataclass(frozen=True, slots=True)
class DayPoint:
    """The four running series of one day, as floats."""

    holdings: float
    net_deposits: float
    transaction_cost: float
    dividend_income: float


class StoredVectors:
    """One portfolio's vectors over `length` days from `start` (midnight)."""

    def __init__(
        self,
        start: datetime,
        length: int,
        base_currency: str,
        points: Mapping[date, DayPoint],
    ) -> None:
        self._start = start
        self.length = length
        self.base_currency = base_currency
        columns = self._columns(points)
        self._holdings, self._net, self._cost, self._income = columns

    def _columns(self, points: Mapping[date, DayPoint]) -> tuple[Vector, ...]:
        """A value for every day: a day with a point takes it, a day after the last
        known one repeats it, a day before the first one is zero (nothing was held
        or paid yet)."""
        columns = [np.zeros(self.length, dtype=float) for _ in range(4)]
        first = self._start.date()
        current: DayPoint | None = None
        for offset in range(self.length):
            current = points.get(first + timedelta(days=offset), current)
            if current is None:
                continue
            values = (
                current.holdings,
                current.net_deposits,
                current.transaction_cost,
                current.dividend_income,
            )
            for column, value in zip(columns, values, strict=True):
                column[offset] = value
        return tuple(columns)

    def dates(self) -> list[datetime]:
        return [self._start + timedelta(days=day) for day in range(self.length)]

    def net_deposits(self) -> Vector:
        return self._net

    def transaction_cost(self) -> Vector:
        return self._cost

    def dividend_income(self) -> Vector:
        return self._income

    def sum_value(self) -> Vector:
        return self._holdings

    def profit(self) -> Vector:
        return self._holdings - self._cost + self._income

    def free_cash(self) -> Vector:
        return self._net - self._cost + self._income

    def portfolio_value(self) -> Vector:
        return self.free_cash() + self._holdings

    def twr_index(self) -> Vector:
        return twr_index(self.portfolio_value(), self._net)

    def drawdown(self) -> Vector:
        return drawdown(self.twr_index())

    def xirr(self) -> Vector:
        return xirr(self.portfolio_value(), self._net)


# Request key -> the method that answers it; the mirror of `VECTORS`.
STORED_VECTORS = {
    "net_deposits_vector": StoredVectors.net_deposits,
    "transaction_cost_vector": StoredVectors.transaction_cost,
    "profit_vector": StoredVectors.profit,
    "dividend_income_vector": StoredVectors.dividend_income,
    "free_cash_vector": StoredVectors.free_cash,
    "pocket_value_vector": StoredVectors.portfolio_value,
    "portfolio_value_vector": StoredVectors.portfolio_value,
    "twr_index_vector": StoredVectors.twr_index,
    "drawdown_vector": StoredVectors.drawdown,
    "xirr_vector": StoredVectors.xirr,
}

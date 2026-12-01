"""One portfolio's vectors in the account currency (DEC-01, DEC-03, DEC-05), and
the sums of them over portfolios. The source is a `VectorCalculator` or
`StoredVectors`; the rate is given, so the caller decides where it comes from.

Money that moved (deposits and withdrawals as net deposits, transaction costs,
dividends) keeps the rate of the day it moved: each day's change is converted at
that day's rate and added up, so a deposit never changes with the exchange rate.
Money held (the assets, the free cash) is valued at each day's rate. The change
that the rate causes on what is held therefore lands in the profit."""

from collections.abc import Mapping
from typing import Protocol

import numpy as np

from app.modules.portfolios.services.series import Vector

type AccountParts = dict[str, Vector | dict[str, Vector]]


class AccountSource(Protocol):
    """What the account needs of a portfolio's vectors, in its own currency."""

    def net_deposits(self) -> Vector: ...

    def transaction_cost(self) -> Vector: ...

    def dividend_income(self) -> Vector: ...

    def free_cash(self) -> Vector: ...

    def sum_value(self) -> Vector: ...


def booked(total: Vector, rate: Vector) -> Vector:
    """A cumulative flow in the account currency: each day's change at that day's
    rate, added up. Its value is fixed on the day the change happened."""
    return np.cumsum(np.diff(total, prepend=0.0) * rate)


def in_account_currency(
    source: AccountSource,
    rate: Vector,
    classes: Mapping[str, Vector] | None = None,
) -> AccountParts:
    """One portfolio's account vectors. `rate` is units of the account currency per
    unit of the portfolio's base currency, day by day. `classes` are the value of
    each asset class in the portfolio's currency, given only when the request asks
    for them (the stored series cannot tell them)."""
    net_deposits = booked(source.net_deposits(), rate)
    transaction_cost = booked(source.transaction_cost(), rate)
    dividend_income = booked(source.dividend_income(), rate)
    free_cash = source.free_cash() * rate
    value = free_cash + source.sum_value() * rate
    parts: AccountParts = {
        "net_deposits_vector": net_deposits,
        "transaction_cost_vector": transaction_cost,
        "dividend_income_vector": dividend_income,
        "free_cash_vector": free_cash,
        "profit_vector": value - net_deposits,
        "portfolio_value_vector": value,
        "pocket_value_vector": value,
    }
    if classes is not None:
        parts["asset_classes"] = {
            name: series * rate for name, series in classes.items()
        }
    return parts


def add(
    total: Vector | dict[str, Vector] | None, part: Vector | dict[str, Vector]
) -> Vector | dict[str, Vector]:
    """The running sum of one vector over the portfolios; a per-class dict is summed
    class by class (a class held in only some portfolios counts from those)."""
    if total is None:
        return part
    if isinstance(total, dict) and isinstance(part, dict):
        merged = dict(total)
        for name, series in part.items():
            merged[name] = merged[name] + series if name in merged else series
        return merged
    if isinstance(total, np.ndarray) and isinstance(part, np.ndarray):
        return total + part
    raise TypeError("A vector and a per-class vector cannot be summed")

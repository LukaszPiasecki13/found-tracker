"""Chart series stored next to the daily rows (ADR-0025, extending ADR-0016).

Level 2 of the domain (DOM-9): a component (DOM-10). `DailySeriesBuilder` replays a
portfolio's history day by day and writes down the four running series the charts
are made of - the value of the holdings, the net deposits, the transaction cost and
the dividend income - in the portfolio's currency. Every other chart vector (free
cash, profit, value, return index, drawdown, XIRR) is derived from these four.

The rules are those of the vector calculator in `services/` (see
`services/operation_flows.py`), not the ledger's: a deposit, a withdrawal, a split
and a bond coupon add only their fee to the cost, and a bond coupon is neither
dividend nor cash. Exact `Decimal` arithmetic, nothing rounded (ADR-0010).
"""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

from app.modules.portfolios.domain.enums import OperationType
from app.modules.portfolios.domain.errors import MissingSeriesInputError
from app.modules.portfolios.domain.ledger import OperationInput
from app.modules.portfolios.domain.snapshots import Closes, DatedOperation

# Bump it when the stored series change meaning: every portfolio stored with an
# older version is rebuilt from its first day (`Portfolio.series_version`).
SERIES_VERSION: int = 1

# Daily rates by asset id, then by day: units of the portfolio's currency per unit
# of the asset's currency, already filled over weekends and holidays.
Rates = Mapping[int, Mapping[date, Decimal]]

_ZERO = Decimal("0")
_ONE = Decimal("1")


@dataclass(frozen=True, slots=True)
class SeriesRow:
    """One day of the chart series. `holdings_value` is `None` when a held asset
    has no close or rate that day; the three running totals are always known."""

    day: date
    holdings_value: Decimal | None
    net_deposits: Decimal
    transaction_cost: Decimal
    dividend_income: Decimal


def _net_deposit_change(operation: OperationInput) -> Decimal:
    amount = operation.amount or _ZERO
    match operation.operation_type:
        case OperationType.DEPOSIT:
            return amount
        case OperationType.WITHDRAWAL:
            return -amount
    return _ZERO


def _transaction_cost_change(operation: OperationInput) -> Decimal:
    """What the operation cost, in the portfolio's currency (the vector rule): a
    buy its price and fee, a sell its proceeds net of the fee (negative), a
    dividend its fee, interest a negative cost, a charge its amount and fee;
    anything else only its fee."""
    fx_rate = operation.fx_rate
    amount = operation.amount or _ZERO
    match operation.operation_type:
        case OperationType.BUY:
            return (operation.quantity * operation.price + operation.fee) * fx_rate
        case OperationType.SELL:
            return -(operation.quantity * operation.price - operation.fee) * fx_rate
        case OperationType.DIVIDEND:
            return operation.fee * fx_rate
        case OperationType.INTEREST:
            return -amount + operation.fee
        case OperationType.FEE:
            return amount + operation.fee
    return operation.fee


def _dividend_income_change(operation: OperationInput) -> Decimal:
    if operation.operation_type != OperationType.DIVIDEND:
        return _ZERO
    return (operation.amount or _ZERO) * operation.fx_rate


def _apply_quantity(held: dict[int, Decimal], operation: OperationInput) -> None:
    asset_id = operation.asset_id
    if asset_id is None:
        return
    match operation.operation_type:
        case OperationType.BUY:
            held[asset_id] = held.get(asset_id, _ZERO) + operation.quantity
        case OperationType.SELL:
            held[asset_id] = held.get(asset_id, _ZERO) - operation.quantity
        case OperationType.SPLIT:
            held[asset_id] = held.get(asset_id, _ZERO) * (operation.ratio or _ONE)


def _holdings_value(
    held: Mapping[int, Decimal],
    closes: Closes,
    rates: Rates,
    foreign: Collection[int],
    day: date,
) -> Decimal:
    """Quantity x close x rate of every asset held that day. Raises
    MissingSeriesInputError for a held asset without a close, or a foreign one
    without a rate."""
    total = _ZERO
    for asset_id, quantity in held.items():
        if quantity == _ZERO:
            continue
        close = closes.get(asset_id, {}).get(day)
        if close is None:
            raise MissingSeriesInputError(asset_id, day, "close")
        rate = _ONE
        if asset_id in foreign:
            found = rates.get(asset_id, {}).get(day)
            if found is None:
                raise MissingSeriesInputError(asset_id, day, "rate")
            rate = found
        total += quantity * close * rate
    return total


class DailySeriesBuilder:
    """Builds the chart series of one portfolio (built in `wiring.py`, DOM-10)."""

    def build(
        self,
        operations: Sequence[DatedOperation],
        closes: Closes,
        rates: Rates,
        *,
        start: date,
        end: date,
        foreign: Collection[int] = (),
    ) -> list[SeriesRow]:
        """Rows for `start <= day <= end`. `operations` is the whole history in
        ledger order: the days before `start` are only replayed, so the running
        totals and the held quantities carry into the range. `closes` and `rates`
        are already filled over days the market was shut; `foreign` are the assets
        quoted in another currency than the portfolio's. Never raises for missing
        market data: such a day has `holdings_value=None`."""
        if not operations:
            return []
        held: dict[int, Decimal] = {}
        net_deposits = transaction_cost = dividend_income = _ZERO
        rows: list[SeriesRow] = []
        position = 0
        day = min(start, operations[0].day)
        while day <= end:
            while position < len(operations) and operations[position].day <= day:
                operation = operations[position].operation
                net_deposits += _net_deposit_change(operation)
                transaction_cost += _transaction_cost_change(operation)
                dividend_income += _dividend_income_change(operation)
                _apply_quantity(held, operation)
                position += 1
            if day >= start:
                try:
                    holdings: Decimal | None = _holdings_value(
                        held, closes, rates, foreign, day
                    )
                except MissingSeriesInputError:
                    holdings = None
                rows.append(
                    SeriesRow(
                        day=day,
                        holdings_value=holdings,
                        net_deposits=net_deposits,
                        transaction_cost=transaction_cost,
                        dividend_income=dividend_income,
                    )
                )
            day += timedelta(days=1)
        return rows

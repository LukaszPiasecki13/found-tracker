"""What one operation changes in the chart vectors: the running totals of
quantity, net deposits, transaction cost and dividend income, in the
portfolio's currency like the ledger's cash, plus the lookups of the asset it is
about. Pure functions over `Operation` rows (`VectorCalculator` sums them)."""

from collections.abc import Iterable, Sequence
from datetime import UTC, date, datetime
from decimal import Decimal

from app.modules.assets.constants import SOURCE_MANUAL
from app.modules.assets.models.assets import Asset
from app.modules.assets.models.fx_rates import FxRate
from app.modules.portfolios.domain import OperationType
from app.modules.portfolios.exceptions import MixedBaseCurrenciesError
from app.modules.portfolios.models import Operation

_ZERO = Decimal("0")


def naive_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value
    return value.astimezone(UTC).replace(tzinfo=None)


def ticker_of(operation: Operation) -> str:
    if operation.asset is None:
        raise ValueError(f"Operation {operation.id} has no asset")
    return operation.asset.ticker


def asset_class_name(operation: Operation) -> str:
    if operation.asset is None:
        raise ValueError(f"Operation {operation.id} has no asset")
    return operation.asset.asset_class.name


def asset_currency(operation: Operation) -> str:
    if operation.asset is None:
        raise ValueError(f"Operation {operation.id} has no asset")
    return operation.asset.currency.code


def base_currency_of(operations: Sequence[Operation]) -> str:
    """The one base currency every operation of the request is booked in."""
    codes = {operation.portfolio.base_currency.code for operation in operations}
    if len(codes) != 1:
        raise MixedBaseCurrenciesError(sorted(codes))
    return codes.pop()


def asset_of(operation: Operation) -> Asset:
    if operation.asset is None:
        raise ValueError(f"Operation {operation.id} has no asset")
    return operation.asset


def daily_rates(rows: Iterable[FxRate]) -> dict[date, Decimal]:
    """One rate per day; a manual observation outranks a provider's (ADR-0015)."""
    rates: dict[date, Decimal] = {}
    for row in sorted(rows, key=lambda row: row.source != SOURCE_MANUAL):
        rates.setdefault(row.rate_date, row.rate)
    return rates


def quantity_change(operation: Operation) -> Decimal:
    match operation.operation_type:
        case OperationType.BUY:
            return operation.quantity
        case OperationType.SELL:
            return -operation.quantity
    return _ZERO


def net_deposit_change(operation: Operation) -> Decimal:
    amount = operation.amount or _ZERO
    match operation.operation_type:
        case OperationType.DEPOSIT:
            return amount
        case OperationType.WITHDRAWAL:
            return -amount
    return _ZERO


def transaction_cost_change(operation: Operation) -> Decimal:
    """What the operation cost, in the portfolio's currency like the ledger's
    cash: a buy its price and fee, a sell gives back its proceeds net of the fee,
    a dividend costs its fee, a cash operation its fee; interest is a negative
    cost (its amount less the fee) and a charge costs its amount and fee."""
    fx_rate = operation.fx_rate
    match operation.operation_type:
        case OperationType.BUY:
            return (operation.quantity * operation.price + operation.fee) * fx_rate
        case OperationType.SELL:
            return -(operation.quantity * operation.price - operation.fee) * fx_rate
        case OperationType.DIVIDEND:
            return operation.fee * fx_rate
        case OperationType.INTEREST:
            return -(operation.amount or _ZERO) + operation.fee
        case OperationType.FEE:
            return (operation.amount or _ZERO) + operation.fee
    return operation.fee


def dividend_income_change(operation: Operation) -> Decimal:
    """The gross dividend paid, in the portfolio's currency."""
    if operation.operation_type != OperationType.DIVIDEND:
        return _ZERO
    return (operation.amount or _ZERO) * operation.fx_rate

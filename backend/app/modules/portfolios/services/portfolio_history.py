"""A portfolio's history as the daily rows and the chart series read it: the
calendar day of an operation, the assets it touches and which of them are quoted in
another currency than the portfolio's. Pure functions over `Operation` rows."""

from datetime import UTC, date, datetime

from app.modules.assets.models import Asset
from app.modules.portfolios.domain import DatedOperation, OperationInput
from app.modules.portfolios.models import Operation, Portfolio


def operation_day(moment: datetime) -> date:
    """The calendar day (UTC) an operation lands on."""
    if moment.tzinfo is None:
        return moment.date()
    return moment.astimezone(UTC).date()


def assets_of(history: list[Operation]) -> list[Asset]:
    seen: dict[int, Asset] = {}
    for operation in history:
        if operation.asset is not None:
            seen[operation.asset.id] = operation.asset
    return list(seen.values())


def foreign_assets(portfolio: Portfolio, assets: list[Asset]) -> set[int]:
    """The assets quoted in another currency than the portfolio's."""
    return {
        asset.id for asset in assets if asset.currency_id != portfolio.base_currency_id
    }


def dated_operations(history: list[Operation]) -> list[DatedOperation]:
    return [
        DatedOperation(
            operation_day(op.operation_date), OperationInput.from_operation(op)
        )
        for op in history
    ]

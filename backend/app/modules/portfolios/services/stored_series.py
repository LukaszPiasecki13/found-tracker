"""Reading the stored chart series (ADR-0025): is a portfolio's `portfolios_daily`
fresh enough to draw its charts, and if so the vectors made of its rows.

A request never waits for the market-data provider (ADR-0024), and a fresh
portfolio never needs the calculator: the closed days come from the stored rows,
today - which is never stored - is one day built from the latest stored quotes and
rates. When the rows cannot serve the request, `StoredSeriesUnavailable` says why
and the caller falls back to `VectorCalculator`, which gives the same numbers the
slow way."""

from collections.abc import Callable, Mapping, Sequence
from datetime import date, datetime, timedelta
from decimal import Decimal

from app.core.utils import utc_today
from app.modules.assets.exceptions import RateMissingError
from app.modules.assets.services.fx_rates import FxRateService
from app.modules.assets.services.prices import PriceQuote, PriceService
from app.modules.portfolios.domain import DailySeriesBuilder, SeriesRow
from app.modules.portfolios.models import Operation, Portfolio, PortfolioDaily
from app.modules.portfolios.repositories.daily import DailyRepository
from app.modules.portfolios.repositories.operations import OperationRepository
from app.modules.portfolios.services.daily_series import (
    series_gap_day,
    series_ready,
)
from app.modules.portfolios.services.market_changes import MarketChangeService
from app.modules.portfolios.services.portfolio_history import (
    assets_of,
    dated_operations,
    foreign_assets,
    operation_day,
)
from app.modules.portfolios.services.snapshots import unfillable_day
from app.modules.portfolios.services.stored_vectors import (
    DayPoint,
    StoredSeriesUnavailable,
    StoredVectors,
)

_ONE_DAY = timedelta(days=1)


def _point(
    holdings: Decimal | None,
    net_deposits: Decimal | None,
    transaction_cost: Decimal | None,
    dividend_income: Decimal | None,
) -> DayPoint | None:
    """A day as floats; `None` when any of the four is unknown (a row of before the
    series existed, or a held asset without a close)."""
    values = (holdings, net_deposits, transaction_cost, dividend_income)
    if any(value is None for value in values):
        return None
    return DayPoint(*(float(value) for value in values if value is not None))


class StoredSeriesReader:
    """Vectors from `portfolios_daily` for portfolios whose rows are current."""

    def __init__(
        self,
        daily_repo: DailyRepository,
        operation_repo: OperationRepository,
        prices: PriceService,
        fx_rates: FxRateService,
        changes: MarketChangeService,
        today: Callable[[], date] = utc_today,
    ) -> None:
        self._daily = daily_repo
        self._operations = operation_repo
        self._prices = prices
        self._fx_rates = fx_rates
        self._changes = changes
        self._today = today

    def read(
        self, portfolios: Sequence[Portfolio], start: datetime, end: datetime
    ) -> dict[int, StoredVectors]:
        """The vectors of each portfolio that has operations, over `start..end`
        (days, both included), keyed by portfolio id. Raises
        StoredSeriesUnavailable when any portfolio's rows cannot serve the range."""
        if not portfolios:
            return {}
        if self._changes.has_pending():
            raise StoredSeriesUnavailable("stale_rows")
        ids = [portfolio.id for portfolio in portfolios]
        history = self._operations.list_by_portfolios(ids)
        today = self._today()
        yesterday = today - _ONE_DAY
        first_day, last_day = start.date(), min(end.date(), yesterday)
        last_rows = self._daily.last_rows(ids)
        rows = self._daily.list_range(ids, first_day, last_day)
        length = int((end - start).total_seconds() // (24 * 60 * 60)) + 1
        reasons = [
            reason
            for portfolio in portfolios
            if history.get(portfolio.id)
            and (
                reason := self._not_ready(
                    portfolio,
                    history[portfolio.id],
                    yesterday,
                    last_rows.get(portfolio.id),
                )
            )
        ]
        if reasons:
            # A rebuild helps only when every reason is one it repairs.
            raise StoredSeriesUnavailable(
                "stale_rows" if "stale_rows" in reasons else reasons[0]
            )
        quotes = self._quotes(history) if end.date() >= today else {}
        rates: dict[tuple[str, str], Decimal] = {}
        result: dict[int, StoredVectors] = {}
        for portfolio in portfolios:
            operations = history.get(portfolio.id, [])
            if not operations:
                continue
            points = self._points(rows[portfolio.id])
            if end.date() >= today:
                points.update(
                    self._tail_points(
                        portfolio, operations, (today, end.date()), quotes, rates
                    )
                )
            result[portfolio.id] = StoredVectors(
                start, length, portfolio.base_currency.code, points
            )
        return result

    def _not_ready(
        self,
        portfolio: Portfolio,
        operations: list[Operation],
        yesterday: date,
        last_row: PortfolioDaily | None,
    ) -> str | None:
        """Why the portfolio's rows cannot serve the charts, `None` when they can.
        A rebuild repairs only `stale_rows`: not a series that is incomplete today
        (`series_gap`), nor one the rebuild already failed on today (`unfillable`)."""
        first = min(operation_day(op.operation_date) for op in operations)
        if series_ready(portfolio, first, yesterday, last_row):
            return None
        today = self._today()
        if series_gap_day(portfolio.id) == today:
            return "series_gap"
        if unfillable_day(portfolio.id) == today:
            return "unfillable"
        return "stale_rows"

    @staticmethod
    def _points(rows: list[PortfolioDaily]) -> dict[date, DayPoint]:
        points: dict[date, DayPoint] = {}
        for row in rows:
            point = _point(
                row.holdings_value,
                row.net_deposits,
                row.transaction_cost,
                row.dividend_income,
            )
            if point is None:
                raise StoredSeriesUnavailable("series_gap")
            points[row.day] = point
        return points

    def _quotes(self, history: Mapping[int, list[Operation]]) -> dict[int, PriceQuote]:
        """The latest stored quote of every asset of every portfolio, in one query."""
        assets = {
            asset.id: asset
            for operations in history.values()
            for asset in assets_of(operations)
        }
        return self._prices.latest_quotes(list(assets.values())) if assets else {}

    def _tail_points(
        self,
        portfolio: Portfolio,
        operations: list[Operation],
        span: tuple[date, date],
        quotes: Mapping[int, PriceQuote],
        rates: dict[tuple[str, str], Decimal],
    ) -> dict[date, DayPoint]:
        """Today, and the days of the range after it, built (not stored) from the
        latest stored quotes and rates, no matter how old (the provider is not
        asked): the market is taken to stand still, so only an operation dated
        after today moves a later day. Raises StoredSeriesUnavailable for a held
        asset without a quote, or a foreign one without a rate."""
        today, last = span
        days = [today + timedelta(days=n) for n in range((last - today).days + 1)]
        assets = assets_of(operations)
        foreign = foreign_assets(portfolio, assets)
        closes = {
            asset_id: dict.fromkeys(days, quote.close)
            for asset_id, quote in quotes.items()
        }
        asset_rates: dict[int, dict[date, Decimal]] = {}
        base = portfolio.base_currency.code
        for asset in assets:
            if asset.id not in foreign:
                continue
            pair = (asset.currency.code, base)
            if pair not in rates:
                try:
                    rates[pair] = self._fx_rates.get_rate(*pair, today).rate
                except RateMissingError as err:
                    raise StoredSeriesUnavailable("missing_rate") from err
            asset_rates[asset.id] = dict.fromkeys(days, rates[pair])
        built = DailySeriesBuilder().build(
            dated_operations(operations),
            closes,
            asset_rates,
            start=today,
            end=last,
            foreign=foreign,
        )
        return {row.day: self._point_of(row) for row in built}

    @staticmethod
    def _point_of(row: SeriesRow) -> DayPoint:
        point = _point(
            row.holdings_value,
            row.net_deposits,
            row.transaction_cost,
            row.dividend_income,
        )
        if point is None:
            raise StoredSeriesUnavailable("missing_quote")
        return point

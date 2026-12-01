"""Writing the chart series next to the daily rows (ADR-0025).

`SnapshotService._rebuild` rebuilds `portfolios_daily` for a portfolio; the four
running series the charts are made of (`SeriesRow`) are written in the same pass.
`DailySeriesWriter.prepare` runs before the portfolio's row lock, like the provider
closes do: it stores the provider's exchange rates when the stored ones fall short.
Under the lock `build` makes the series from the same history the daily rows are
built from (a write that lands between the two must not split them) and the stored
prices and rates, and `store_rows` writes them. The writer knows nothing of
`SnapshotService`.

The inputs are filled the way the vector calculator fills them (`VectorCalculator`):
a close or a rate missing for a day is carried forward, a leading gap is carried in
from the last stored day just before the range or filled backward, so weekends and
holidays are never a gap. A day that still has no close or rate has `NULL` holdings:
the series are then incomplete, the portfolio's `series_version` is not raised and
the charts keep using the calculator for it (DEC-11).
"""

import logging
from collections.abc import Mapping, Sequence
from dataclasses import replace
from datetime import date, timedelta
from decimal import Decimal

from app.core.market_data import MarketDataUnavailableError
from app.modules.assets.services.fx_rates import FxRateService
from app.modules.assets.services.market_data import MarketDataService
from app.modules.assets.services.prices import PriceService
from app.modules.portfolios.domain import (
    SERIES_VERSION,
    DailyRow,
    DailySeriesBuilder,
    OperationType,
    SeriesRow,
)
from app.modules.portfolios.models import Operation, Portfolio, PortfolioDaily
from app.modules.portfolios.repositories.daily import DailyRepository
from app.modules.portfolios.repositories.operations import OperationRepository
from app.modules.portfolios.services.operation_flows import daily_rates
from app.modules.portfolios.services.portfolio_history import (
    assets_of,
    dated_operations,
    foreign_assets,
)
from app.modules.portfolios.services.series import (
    LOOKBACK_DAYS,
    carried_into,
    reaches,
)

logger = logging.getLogger(__name__)

_ONE_DAY = timedelta(days=1)
_TRADED = (OperationType.BUY, OperationType.SELL, OperationType.SPLIT)

# Portfolios (by id) whose series could not be completed - a held asset had no close
# or rate - and the day that was found out. Until the day ends they are not rebuilt in
# full again (that would call the provider every time) and the charts of a portfolio
# with such a gap are served by the calculator. Per process, like `_UNFILLABLE`.
_SERIES_GAPS: dict[int, date] = {}


def series_gap_day(portfolio_id: int) -> date | None:
    """The day the portfolio's series were found incomplete, if any."""
    return _SERIES_GAPS.get(portfolio_id)


def needs_full_rebuild(portfolio: Portfolio, today: date) -> bool:
    """Whether the portfolio's stored series are of an older version than the code
    writes and must be rebuilt from the first day. A portfolio found incomplete
    today is not tried again before tomorrow."""
    return (
        portfolio.series_version < SERIES_VERSION
        and _SERIES_GAPS.get(portfolio.id) != today
    )


def series_ready(
    portfolio: Portfolio,
    first_day: date,
    yesterday: date,
    last_row: PortfolioDaily | None,
) -> bool:
    """Whether the stored rows of the portfolio can serve the charts: the series
    are of the current version, nothing is stale before today (a mark on today is
    only an operation of today, which is never stored) and the rows reach
    yesterday - a portfolio that starts today has nothing to store yet."""
    if portfolio.series_version < SERIES_VERSION:
        return False
    if portfolio.dirty_from is not None and portfolio.dirty_from <= yesterday:
        return False
    if first_day > yesterday:
        return True
    return last_row is not None and last_row.day >= yesterday


def series_complete(rows: Sequence[DailyRow], series: Sequence[SeriesRow]) -> bool:
    """Whether every built day has its series and a known holdings value."""
    known = {item.day for item in series if item.holdings_value is not None}
    return all(row.day in known for row in rows)


def _filled(
    history: Mapping[date, Decimal], start: date, end: date
) -> dict[date, Decimal]:
    """A value for every day of `start..end`: a gap takes the last value before it,
    the first day the last stored one just before `start` (within `REACH_DAYS`),
    leading gaps the first value after them. `{}` when there is no value at all."""
    values: list[Decimal | None] = [
        history.get(start + timedelta(days=offset))
        for offset in range((end - start).days + 1)
    ]
    if values[0] is None:
        carried = carried_into(history, start)
        if carried is not None:
            values[0] = history[carried]
    forward: list[Decimal | None] = []
    last: Decimal | None = None
    for value in values:
        last = value if value is not None else last
        forward.append(last)
    first = next((value for value in forward if value is not None), None)
    if first is None:
        return {}
    return {
        start + timedelta(days=offset): value if value is not None else first
        for offset, value in enumerate(forward)
    }


class SeriesRowsBuilder:
    """Reads the stored closes and rates of a portfolio, fills them and has the
    domain builder write the series (built in `wiring.py`)."""

    def __init__(
        self, builder: DailySeriesBuilder, prices: PriceService, fx_rates: FxRateService
    ) -> None:
        self._builder = builder
        self._prices = prices
        self._fx_rates = fx_rates

    def rate_gaps(
        self, portfolio: Portfolio, history: list[Operation], start: date, end: date
    ) -> list[str]:
        """The currencies of the held foreign assets whose stored rates to the
        portfolio's currency do not reach `start`: the provider's are fetched first."""
        base = portfolio.base_currency.code
        gaps = []
        for code in self._foreign_currencies(portfolio, history):
            rows = self._fx_rates.history(
                code, base, from_date=start - timedelta(days=LOOKBACK_DAYS), to_date=end
            )
            solid = [row.rate_date for row in rows if not row.is_synthetic]
            if not reaches(solid, start, start):
                gaps.append(code)
        return gaps

    def build(
        self, portfolio: Portfolio, history: list[Operation], start: date, end: date
    ) -> list[SeriesRow]:
        """The series of `start..end`; a day with no close or rate for a held
        asset has `holdings_value=None`."""
        assets = assets_of(history)
        foreign = foreign_assets(portfolio, assets)
        traded = {op.asset_id for op in history if op.operation_type in _TRADED}
        lookback = start - timedelta(days=LOOKBACK_DAYS)
        closes: dict[int, Mapping[date, Decimal]] = {}
        for asset in assets:
            if asset.id not in traded:
                continue
            stored = self._prices.series(
                asset.id, from_date=lookback, to_date=end, fill="none"
            )
            closes[asset.id] = _filled(
                {item.day: item.close for item in stored.items}, start, end
            )
        base = portfolio.base_currency.code
        by_currency: dict[str, dict[date, Decimal]] = {}
        rates: dict[int, Mapping[date, Decimal]] = {}
        for asset in assets:
            if asset.id not in foreign or asset.id not in traded:
                continue
            code = asset.currency.code
            if code not in by_currency:
                rows = self._fx_rates.history(
                    code, base, from_date=lookback, to_date=end
                )
                by_currency[code] = _filled(daily_rates(rows), start, end)
            rates[asset.id] = by_currency[code]
        return self._builder.build(
            dated_operations(history),
            closes,
            rates,
            start=start,
            end=end,
            foreign=foreign,
        )

    @staticmethod
    def _foreign_currencies(portfolio: Portfolio, history: list[Operation]) -> set[str]:
        assets = assets_of(history)
        foreign = foreign_assets(portfolio, assets)
        traded = {op.asset_id for op in history if op.operation_type in _TRADED}
        return {a.currency.code for a in assets if a.id in foreign and a.id in traded}


class DailySeriesWriter:
    """Prepares and stores the chart series of one portfolio."""

    def __init__(
        self,
        daily_repo: DailyRepository,
        operation_repo: OperationRepository,
        rows: SeriesRowsBuilder,
        market_data: MarketDataService,
    ) -> None:
        self._daily = daily_repo
        self._operations = operation_repo
        self._rows = rows
        self._market_data = market_data

    def prepare(self, portfolio: Portfolio, start: date, end: date) -> bool:
        """Before the portfolio is locked: store the provider's exchange rates of
        `start..end` where the stored ones do not reach `start`
        (`backfill_fx_history` commits on its own). `True` when the provider could
        not be reached for some pair: the series are then built with unknown
        holdings (`build(..., unavailable=True)`), the daily rows are not affected."""
        history = self._operations.list_by_portfolio(portfolio.id)
        if not history:
            return False
        base = portfolio.base_currency.code
        unavailable = False
        for code in self._rows.rate_gaps(portfolio, history, start, end):
            try:
                self._market_data.backfill_fx_history(
                    code, base, start - timedelta(days=LOOKBACK_DAYS), end + _ONE_DAY
                )
            except MarketDataUnavailableError:
                logger.info("Rates %s/%s not fetched", code, base, exc_info=True)
                unavailable = True
        return unavailable

    def build(
        self,
        portfolio: Portfolio,
        history: list[Operation],
        start: date,
        end: date,
        *,
        unavailable: bool = False,
    ) -> list[SeriesRow]:
        """The series of `start..end` from `history` (the one the daily rows are
        built from) and the stored closes and rates. Stores nothing. `unavailable`
        (what `prepare` returned) leaves every day's holdings `None`."""
        if not history or start > end:
            return []
        series = self._rows.build(portfolio, history, start, end)
        if unavailable:
            return [replace(item, holdings_value=None) for item in series]
        return series

    def store_rows(
        self, portfolio_id: int, rows: Sequence[DailyRow], series: Sequence[SeriesRow]
    ) -> None:
        """Write the daily rows with their series (the caller holds the lock and has
        deleted the stale rows): a day with no series is stored with `NULL`
        series. Never commits."""
        by_day = {item.day: item for item in series}
        stored = []
        for row in rows:
            item = by_day.get(row.day)
            stored.append(
                PortfolioDaily(
                    portfolio_id=portfolio_id,
                    day=row.day,
                    value=row.value,
                    cash=row.cash,
                    inflow=row.inflow,
                    outflow=row.outflow,
                    r_day=row.r_day,
                    twr_index=row.twr_index,
                    holdings_value=item.holdings_value if item else None,
                    net_deposits=item.net_deposits if item else None,
                    transaction_cost=item.transaction_cost if item else None,
                    dividend_income=item.dividend_income if item else None,
                )
            )
        self._daily.add_many(stored)

    @staticmethod
    def settle(
        portfolio: Portfolio,
        rows: Sequence[DailyRow],
        series: Sequence[SeriesRow],
        *,
        full: bool,
        today: date,
    ) -> None:
        """Set the portfolio's `series_version` after a rebuild: a full rebuild
        with complete series makes it current; an incomplete one resets it to 0 so
        the next day tries a full rebuild again, and notes the gap for today."""
        if series_complete(rows, series):
            _SERIES_GAPS.pop(portfolio.id, None)
            if full:
                portfolio.series_version = SERIES_VERSION
            return
        _SERIES_GAPS[portfolio.id] = today
        portfolio.series_version = 0

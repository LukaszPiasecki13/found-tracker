"""Daily snapshots and the portfolio's time-weighted return (ADR-0004, ADR-0016,
ADR-0024).

`SnapshotService` keeps `portfolios_daily` current for one portfolio and turns it
into the cumulative return. A write of an operation only marks the portfolio
`dirty_from` (in its own transaction); the rows are rebuilt by `refresh`, a
background job (the day's market-data refresh, or one a read schedules when it
finds the rows stale): from the first stale day to yesterday, under a row lock on
the portfolio. Today is never stored - it is added live from the current
valuation.

Closes come from the `assets` history (`PriceService`, ADR-0015); `refresh`
stores the provider's daily closes for the days being built first
(`backfill_closes`). A read (`twr`) never calls the provider: it completes stale
rows in memory from the stored closes, and reports the return as pending when a
held asset's history is not stored yet. Anything that makes the number
unreliable - a missing close, a provider failure - gives no return at all
(`None`), never a wrong one, and stores nothing.
"""

import logging
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy.exc import SQLAlchemyError

from app.core.market_data import MarketDataUnavailableError
from app.core.utils import utc_today
from app.modules.assets.constants import SOURCE_YAHOO
from app.modules.assets.models import Asset
from app.modules.assets.services.market_data import MarketDataService
from app.modules.assets.services.prices import PriceQuote, PriceService
from app.modules.portfolios.domain import (
    SERIES_VERSION,
    TWR_METHOD,
    Closes,
    DailyRow,
    DailySnapshotBuilder,
    DatedOperation,
    PortfolioDomainError,
    external_flow,
    return_pct,
    twr_method,
)
from app.modules.portfolios.models import Operation, Portfolio, PortfolioDaily
from app.modules.portfolios.repositories.daily import DailyRepository
from app.modules.portfolios.repositories.operations import OperationRepository
from app.modules.portfolios.repositories.portfolios import PortfolioRepository
from app.modules.portfolios.services.daily_series import (
    DailySeriesWriter,
    needs_full_rebuild,
)
from app.modules.portfolios.services.market_reads import CachedPrices, PriceReads
from app.modules.portfolios.services.portfolio_history import (
    assets_of,
    dated_operations,
    foreign_assets,
)

logger = logging.getLogger(__name__)

# Days before the first built day whose close is read too: a forward fill needs a
# close to carry across a weekend or a holiday (and a series is capped, see below).
_LOOKBACK = timedelta(days=10)
_ONE_DAY = timedelta(days=1)
# `PriceService.series` caps one forward-filled series; a cold build of a very old
# portfolio is cut into windows of this many days.
_WINDOW_DAYS = 3000


def _row(stored: PortfolioDaily) -> DailyRow:
    return DailyRow(
        day=stored.day,
        value=stored.value,
        cash=stored.cash,
        inflow=stored.inflow,
        outflow=stored.outflow,
        r_day=stored.r_day,
        twr_index=stored.twr_index,
    )


@dataclass(frozen=True, slots=True)
class TwrResult:
    """The cumulative time-weighted return in percent and how it was computed.

    `pending` (with no `pct`) means the return cannot be told yet: a held asset's
    stored price history does not reach the days to build, and the background
    `refresh` fetches it (ADR-0024)."""

    pct: Decimal | None
    method: str = TWR_METHOD
    pending: bool = False


TWR_PENDING = TwrResult(pct=None, pending=True)


@dataclass(frozen=True, slots=True)
class _Reads:
    """Where the return of one portfolio reads from: its latest stored row, the
    last row it keeps while rebuilding (before `dirty_from`), and the closes. One
    portfolio reads them from the database as it goes; a list has them loaded for
    all portfolios at once."""

    last_row: Callable[[Portfolio], PortfolioDaily | None]
    kept_row: Callable[[Portfolio], PortfolioDaily | None]
    prices: PriceReads


class _HistoryMissingError(Exception):
    """A held asset's stored closes do not reach the days to build."""


# Portfolios (by id) whose background rebuild found a gap in the closes that the
# provider could not fill, and the day it did. Until the day ends their return is
# unknown (`None`), not pending: waiting would be for nothing. Per process, like the
# provider cache; a restart just tries once more.
_UNFILLABLE: dict[int, date] = {}


def unfillable_day(portfolio_id: int) -> date | None:
    """The day a background rebuild found a gap in the portfolio's closes that the
    provider could not fill, if any."""
    return _UNFILLABLE.get(portfolio_id)


class SnapshotService:
    """Daily rows and the return of the owner's portfolios.

    Two paths (ADR-0024): `twr` serves a request and reads only the database;
    `refresh` runs in the background, fetches the provider's closes of the days
    it builds and stores the rows."""

    def __init__(
        self,
        portfolio_repo: PortfolioRepository,
        daily_repo: DailyRepository,
        operation_repo: OperationRepository,
        price_service: PriceService,
        market_data: MarketDataService,
        builder: DailySnapshotBuilder,
        series: DailySeriesWriter,
        today: Callable[[], date] = utc_today,
    ) -> None:
        self._portfolios = portfolio_repo
        self._daily = daily_repo
        self._operations = operation_repo
        self._prices = price_service
        self._market_data = market_data
        self._builder = builder
        self._series = series
        self._today = today

    def twr(
        self, portfolio: Portfolio, current_value: Decimal | None
    ) -> TwrResult | None:
        """The portfolio's cumulative return since its first operation, in
        percent; `None` when it cannot be told (no operations, no current value,
        a missing close, a database error), `TWR_PENDING` while a held asset's
        price history waits for the background `refresh`.

        Never calls the provider and stores nothing: stored rows that do not
        reach yesterday are completed in memory from the stored closes, by the
        same rules `refresh` stores them with.

        Two approximations keep an otherwise unknowable portfolio computable, and
        name themselves in `method`: an asset with no market price at all is valued
        at its last trade price, and an asset quoted in another currency than the
        portfolio's is converted at its last trade's `fx_rate`. Then today is built
        by the same rules as the days before it (not from the live valuation, which
        uses current prices and rates), so that no jump appears between them."""
        if current_value is None:
            return None
        history = self._operations.list_by_portfolio(portfolio.id)
        if not history:
            return None
        return self._twr_from(portfolio, current_value, history, self._reads(), None)

    def twr_many(
        self, items: Sequence[tuple[Portfolio, Decimal | None]]
    ) -> dict[int, TwrResult | None]:
        """`twr` of several portfolios, keyed by portfolio id, with the data of all
        of them loaded at once (their operations and assets, the latest quotes,
        the stored rows and, for a day built here, the closes) instead of once per
        portfolio. Each result equals `twr`'s. When the batch load fails the
        session is rolled back and each portfolio is asked on its own, so one
        failing statement does not take the whole list down.

        The read caches live for this call only: nothing is kept that a later
        `refresh` could have made stale."""
        results: dict[int, TwrResult | None] = {}
        wanted: list[tuple[Portfolio, Decimal]] = []
        for portfolio, value in items:
            if value is None:
                results[portfolio.id] = None
            else:
                wanted.append((portfolio, value))
        if not wanted:
            return results
        try:
            with self._daily.recover_on_db_error():
                history, quotes, reads = self._load_many([p for p, _ in wanted])
        except SQLAlchemyError:
            logger.info("Returns loaded one by one: batch load failed", exc_info=True)
            for portfolio, value in wanted:
                results[portfolio.id] = self.twr(portfolio, value)
            return results
        for portfolio, value in wanted:
            operations = history[portfolio.id]
            if not operations:
                results[portfolio.id] = None
                continue
            own = {a.id: quotes[a.id] for a in assets_of(operations) if a.id in quotes}
            results[portfolio.id] = self._twr_from(
                portfolio, value, operations, reads, own
            )
        return results

    def _reads(self) -> _Reads:
        """Reads straight from the database, as `twr` does for one portfolio."""
        return _Reads(
            last_row=lambda portfolio: self._daily.last_row(portfolio.id),
            kept_row=lambda portfolio: self._daily.last_row(
                portfolio.id, before=portfolio.dirty_from
            ),
            prices=self._prices,
        )

    def _load_many(
        self, portfolios: list[Portfolio]
    ) -> tuple[dict[int, list[Operation]], dict[int, PriceQuote], _Reads]:
        """The histories, the quotes, the stored rows and the closes `_index_today`
        reads, of all `portfolios`, in a fixed number of queries."""
        ids = [portfolio.id for portfolio in portfolios]
        history = self._operations.list_by_portfolios(ids)
        assets = {a.id: a for ops in history.values() for a in assets_of(ops)}
        quotes = self._prices.latest_quotes(list(assets.values())) if assets else {}
        latest = self._daily.last_rows(ids)
        dirty = {p.id: p.dirty_from for p in portfolios if p.dirty_from is not None}
        kept_dirty = self._daily.last_rows(list(dirty), before=dirty) if dirty else {}
        prices = CachedPrices(self._prices, today=self._today)
        today = self._today()
        needs_today: dict[int, Asset] = {}
        for portfolio in portfolios:
            own = assets_of(history[portfolio.id])
            priceless = any(a.id not in quotes for a in own)
            if priceless or foreign_assets(portfolio, own):
                needs_today.update({a.id: a for a in own})
        if needs_today:
            prices.prefetch(
                list(needs_today),
                from_date=today - _LOOKBACK,
                to_date=today,
                fill="forward",
            )
        reads = _Reads(
            last_row=lambda portfolio: latest.get(portfolio.id),
            kept_row=lambda portfolio: (
                kept_dirty.get(portfolio.id)
                if portfolio.dirty_from is not None
                else latest.get(portfolio.id)
            ),
            prices=prices,
        )
        return history, quotes, reads

    def _twr_from(
        self,
        portfolio: Portfolio,
        current_value: Decimal,
        history: list[Operation],
        reads: _Reads,
        quotes: dict[int, PriceQuote] | None,
    ) -> TwrResult | None:
        """The return of one portfolio from its loaded `history`; `quotes` (of its
        assets) are read here when not given."""
        assets = assets_of(history)
        foreign = foreign_assets(portfolio, assets)
        dated = dated_operations(history)
        today = self._today()
        try:
            # A failed statement (the database's statement timeout, a lock) must
            # not fail the whole list: the return is simply not known now. The
            # session is rolled back first, or every later query of the request
            # would fail on the aborted transaction too.
            with self._daily.recover_on_db_error():
                if quotes is None:
                    quotes = self._prices.latest_quotes(assets)
                previous = self._previous_row(
                    portfolio, dated, assets, foreign, quotes, today - _ONE_DAY, reads
                )
                priceless = {asset.id for asset in assets} - set(quotes)
                if priceless or foreign:
                    index = self._index_today(
                        dated, assets, foreign, previous, today, reads.prices
                    )
                else:
                    flow = sum(
                        (external_flow(d.operation) for d in dated if d.day >= today),
                        Decimal(0),
                    )
                    index = self._builder.index_after(previous, flow, current_value)
        except _HistoryMissingError:
            return TWR_PENDING
        except PortfolioDomainError, SQLAlchemyError:
            logger.info(
                "Return of portfolio %s not computed", portfolio.id, exc_info=True
            )
            return None
        method = twr_method(last_trade=bool(priceless), trade_fx=bool(foreign))
        return TwrResult(return_pct(index), method)

    def refresh(self, portfolio: Portfolio) -> bool:
        """Store the portfolio's daily rows from the first stale day to yesterday,
        after storing the provider's closes of those days (`backfill_closes`).
        `True` when the rows are current afterwards. A provider failure, a missing
        close or a database error is logged and leaves the rows for the next run; a
        gap the provider cannot fill is remembered for the day (`_UNFILLABLE`).

        The background path (ADR-0024): a request never waits for it."""
        history = self._operations.list_by_portfolio(portfolio.id)
        if not history:
            return True
        assets = assets_of(history)
        foreign = foreign_assets(portfolio, assets)
        first_day = dated_operations(history)[0].day
        yesterday = self._today() - _ONE_DAY
        try:
            with self._daily.recover_on_db_error():
                current = self._is_current(
                    portfolio, first_day, yesterday
                ) or self._rebuild(
                    portfolio,
                    assets,
                    foreign,
                    first_day,
                    yesterday,
                    full=needs_full_rebuild(portfolio, self._today()),
                )
        except PortfolioDomainError:
            _UNFILLABLE[portfolio.id] = self._today()
            logger.info(
                "Daily rows of portfolio %s not rebuilt", portfolio.id, exc_info=True
            )
            return False
        except MarketDataUnavailableError as err:
            # A provider outage (e.g. a rate limit) is expected and retried by the
            # next run: its cause is enough, a traceback is noise.
            logger.warning(
                "Daily rows of portfolio %s not rebuilt: %s (%r)",
                portfolio.id,
                err,
                err.__cause__,
            )
            return False
        except SQLAlchemyError:
            logger.info(
                "Daily rows of portfolio %s not rebuilt", portfolio.id, exc_info=True
            )
            return False
        if current:
            _UNFILLABLE.pop(portfolio.id, None)
        return current

    def refresh_stale(self, owner_id: int | None = None) -> int:
        """`refresh` every portfolio of `owner_id`, or of every owner when `None`;
        returns how many are current afterwards."""
        portfolios = (
            self._portfolios.list_all()
            if owner_id is None
            else self._portfolios.list_by_owner(owner_id)
        )
        return sum(1 for portfolio in portfolios if self.refresh(portfolio))

    def _previous_row(
        self,
        portfolio: Portfolio,
        dated: list[DatedOperation],
        assets: list[Asset],
        foreign: set[int],
        quotes: dict[int, PriceQuote],
        yesterday: date,
        reads: _Reads,
    ) -> DailyRow | None:
        """The row of yesterday (or of the last day before it): the stored one when
        the rows are current, else built in memory on top of the last row still
        valid - what `refresh` would store, without storing it. Raises
        _HistoryMissingError, PortfolioDomainError."""
        first_day = dated[0].day
        if self._is_current(portfolio, first_day, yesterday, reads.last_row):
            stored = reads.last_row(portfolio)
            return _row(stored) if stored is not None else None
        kept = reads.kept_row(portfolio)
        previous = _row(kept) if kept is not None else None
        start = kept.day + _ONE_DAY if kept is not None else first_day
        if start > yesterday:
            return previous
        waiting_is_pointless = _UNFILLABLE.get(portfolio.id) == self._today()
        if not waiting_is_pointless and self._history_missing(
            dated, assets, quotes, start, yesterday, reads.prices
        ):
            raise _HistoryMissingError
        rows = self._build(dated, assets, foreign, start, yesterday, kept, reads.prices)
        return rows[-1] if rows else previous

    def _history_missing(
        self,
        dated: list[DatedOperation],
        assets: list[Asset],
        quotes: dict[int, PriceQuote],
        start: date,
        end: date,
        prices: PriceReads,
    ) -> bool:
        """Whether an asset priced by the provider has no close within `_LOOKBACK`
        before the first day of `start..end` it is traded by: only the background
        `refresh` may fetch that history. An asset without any close is valued at
        its last trade, by `refresh` as much as here, so it needs nothing; one priced
        by hand or by the bond feed has no provider history to wait for."""
        first_trade: dict[int, date] = {}
        for item in dated:
            asset_id = item.operation.asset_id
            if asset_id is not None:
                earliest = first_trade.get(asset_id, item.day)
                first_trade[asset_id] = min(item.day, earliest)
        for asset in assets:
            quote = quotes.get(asset.id)
            if (
                quote is None
                or quote.source != SOURCE_YAHOO
                or asset.id not in first_trade
            ):
                continue
            needed = max(start, first_trade[asset.id])
            if needed > end:
                continue
            close = prices.find_close(asset.id, needed)
            if close is None or needed - close.price_date > _LOOKBACK:
                return True
        return False

    def _index_today(
        self,
        dated: list[DatedOperation],
        assets: list[Asset],
        foreign: set[int],
        previous: DailyRow | None,
        today: date,
        prices: PriceReads,
    ) -> Decimal:
        """The cumulative index at the end of today, built (not stored) like the
        stored days: today's row on top of yesterday's."""
        closes = self._closes(assets, today, today, prices)
        rows = self._builder.build(
            dated, closes, start=today, end=today, previous=previous, foreign=foreign
        )
        if rows:
            return rows[-1].twr_index
        return previous.twr_index if previous else Decimal(1)

    # --- Rebuild ---

    def _is_current(
        self,
        portfolio: Portfolio,
        first_day: date,
        yesterday: date,
        last_row: Callable[[Portfolio], PortfolioDaily | None] | None = None,
    ) -> bool:
        """Whether the stored rows already reach yesterday and none is stale (a
        portfolio whose first day is today has nothing to store yet), and their
        series are not of an older version that is still to be rebuilt."""
        if portfolio.dirty_from is not None:
            return False
        if needs_full_rebuild(portfolio, self._today()):
            return False
        if first_day > yesterday:
            return True
        last = (
            last_row(portfolio)
            if last_row is not None
            else self._daily.last_row(portfolio.id)
        )
        return last is not None and last.day >= yesterday

    def _rebuild(
        self,
        portfolio: Portfolio,
        assets: list[Asset],
        foreign: set[int],
        first_day: date,
        yesterday: date,
        *,
        full: bool = False,
    ) -> bool:
        """Store the days from the first stale one to yesterday - with the chart
        series of ADR-0025 - or, when `full`, every day from the portfolio's first
        (the series are of an older version). `False` when the portfolio changed
        under us (the next read rebuilds); raises MarketDataUnavailableError,
        PortfolioDomainError (a missing close, a refused history)."""
        kept = (
            None
            if full
            else self._daily.last_row(portfolio.id, before=portfolio.dirty_from)
        )
        first = kept.day + _ONE_DAY if kept is not None else first_day
        rates_unavailable = False
        if first <= yesterday:
            if assets:
                # Provider closes are fetched, and committed, before the row lock.
                self._market_data.backfill_closes(
                    assets, first - _LOOKBACK, yesterday + _ONE_DAY
                )
            rates_unavailable = self._series.prepare(portfolio, first, yesterday)
        dirty_seen = portfolio.dirty_from
        with self._daily.transaction():
            self._portfolios.lock_owned(portfolio.id, portfolio.owner_id)
            fresh = self._portfolios.get_owned(portfolio.id, portfolio.owner_id)
            if fresh.dirty_from != dirty_seen:
                # Someone rebuilt and cleared the mark meanwhile (current); or a
                # write marked it (the next read rebuilds).
                return fresh.dirty_from is None
            if full and fresh.series_version >= SERIES_VERSION:
                return fresh.dirty_from is None  # another process rebuilt in full
            history = self._operations.list_by_portfolio(portfolio.id)
            dated = dated_operations(history)
            kept = (
                None
                if full
                else self._daily.last_row(portfolio.id, before=fresh.dirty_from)
            )
            start = kept.day + _ONE_DAY if kept is not None else dated[0].day
            rows = self._build(
                dated, assets_of(history), foreign, start, yesterday, kept
            )
            # Stale rows start at `dirty_from`, which may lie before `start` when
            # nothing is left to build up to yesterday.
            stale = min(start, fresh.dirty_from or start)
            self._daily.delete_from(portfolio.id, stale)
            series = self._series.build(
                portfolio, history, start, yesterday, unavailable=rates_unavailable
            )
            self._series.store_rows(portfolio.id, rows, series)
            fresh.dirty_from = None
            self._series.settle(fresh, rows, series, full=full, today=self._today())
            self._portfolios.update(fresh)
        return True

    def _build(
        self,
        dated: list[DatedOperation],
        assets: list[Asset],
        foreign: set[int],
        start: date,
        end: date,
        kept: PortfolioDaily | None,
        prices: PriceReads | None = None,
    ) -> list[DailyRow]:
        """Rows for `start..end`, in windows the price series can serve."""
        rows: list[DailyRow] = []
        previous = _row(kept) if kept is not None else None
        while start <= end:
            window_end = min(end, start + timedelta(days=_WINDOW_DAYS))
            closes = self._closes(assets, start, window_end, prices)
            built = self._builder.build(
                dated,
                closes,
                start=start,
                end=window_end,
                previous=previous,
                foreign=foreign,
            )
            rows.extend(built)
            previous = built[-1] if built else previous
            start = window_end + _ONE_DAY
        return rows

    def _closes(
        self,
        assets: list[Asset],
        start: date,
        end: date,
        prices: PriceReads | None = None,
    ) -> Closes:
        """Each asset's closes for `start..end`, carried forward over days without
        one (a series starts `_LOOKBACK` earlier so the first day has a close)."""
        source = prices or self._prices
        closes: dict[int, dict[date, Decimal]] = {}
        for asset in assets:
            series = source.series(
                asset.id, from_date=start - _LOOKBACK, to_date=end, fill="forward"
            )
            closes[asset.id] = {item.day: item.close for item in series.items}
        return closes

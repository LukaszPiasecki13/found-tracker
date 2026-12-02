"""Turning manual price and rate corrections into stale marks (ADR-0016 item 4,
ADR-0025).

`assets` logs every manual correction (`assets_price_change`). Here the portfolios
read that log with a cursor of their own (`portfolios_market_cursor`) and mark each
portfolio the change reaches `dirty_from` the day it starts at - a price moves the
portfolios that trade the asset, a rate the portfolios kept in one currency of the
pair that hold an asset quoted in the other. The marks are what the existing
rebuild (`SnapshotService.refresh`) works from; nothing is rebuilt here, since the
rebuild fetches from the provider and must not run inside the cursor's transaction.

Marking is idempotent (a mark never moves forward). A correction is read only once
it is `_GRACE` old: ids are handed out before a transaction commits, so a change
committed late could otherwise appear behind a cursor that has moved past it.
"""

import logging
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta

from app.modules.assets.models.price_change import KIND_PRICE, PriceChange
from app.modules.assets.services.price_changes import PriceChangeService
from app.modules.portfolios.repositories.market_cursor import MarketCursorRepository
from app.modules.portfolios.repositories.operations import OperationRepository
from app.modules.portfolios.repositories.portfolios import PortfolioRepository

logger = logging.getLogger(__name__)

# How old a logged change must be before it is read: far longer than the
# transaction that writes it, so a lower id is never committed after a higher one
# has been read.
_GRACE = timedelta(seconds=3)


def _utc_now() -> datetime:
    return datetime.now(UTC)


class MarketChangeService:
    """Reads the correction log and marks the portfolios it concerns."""

    def __init__(
        self,
        cursor_repo: MarketCursorRepository,
        portfolio_repo: PortfolioRepository,
        operation_repo: OperationRepository,
        changes: PriceChangeService,
        now: Callable[[], datetime] = _utc_now,
    ) -> None:
        self._cursor = cursor_repo
        self._portfolios = portfolio_repo
        self._operations = operation_repo
        self._changes = changes
        self._now = now

    def has_pending(self) -> bool:
        """Whether a correction was logged that the cursor has not passed yet."""
        return self._changes.latest_id() > self._cursor.current()

    def rebuild_dirty(self, batch_size: int = 1000) -> int:
        """Mark the portfolios of every unread correction `dirty_from` its day, in
        batches of `batch_size` - each its own transaction, under the cursor's lock -
        until none is left; returns how many portfolios were marked (a portfolio
        marked by two batches counts twice). The rebuild itself is left to
        `SnapshotService.refresh`."""
        marked = 0
        while True:
            batch, full = self._mark_batch(batch_size)
            marked += batch
            if not full:
                return marked

    def _mark_batch(self, batch_size: int) -> tuple[int, bool]:
        """One batch; `(portfolios marked, whether more may be waiting)`."""
        with self._cursor.transaction():
            position = self._cursor.lock().last_change_id
            changes = self._changes.list_after(position, batch_size)
            ripe = self._ripe(changes)
            if not ripe:
                return 0, False
            earliest: dict[int, date] = {}
            for change in ripe:
                for portfolio_id in self._reached(change):
                    known = earliest.get(portfolio_id, change.changed_from)
                    earliest[portfolio_id] = min(known, change.changed_from)
            by_day: dict[date, list[int]] = {}
            for portfolio_id, day in earliest.items():
                by_day.setdefault(day, []).append(portfolio_id)
            for day, portfolio_ids in by_day.items():
                self._portfolios.mark_dirty_from(portfolio_ids, day)
            self._cursor.advance(ripe[-1].id)
        logger.info(
            "Marked %s portfolios for %s price changes", len(earliest), len(ripe)
        )
        return len(earliest), len(changes) == batch_size and len(ripe) == len(changes)

    def _ripe(self, changes: list[PriceChange]) -> list[PriceChange]:
        """The leading changes old enough to be read (the log is in id order, so a
        young one holds back every later one)."""
        cutoff = self._now() - _GRACE
        ripe: list[PriceChange] = []
        for change in changes:
            if change.recorded_at > cutoff:
                break
            ripe.append(change)
        return ripe

    def _reached(self, change: PriceChange) -> list[int]:
        if change.kind == KIND_PRICE:
            assert change.asset_id is not None
            return self._operations.portfolio_ids_with_asset(change.asset_id)
        assert change.from_currency_id is not None
        assert change.to_currency_id is not None
        return self._operations.portfolio_ids_with_currency_pair(
            change.from_currency_id, change.to_currency_id
        )

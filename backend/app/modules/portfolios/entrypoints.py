"""Operations on `portfolios` that run outside an HTTP request (ADR-0002): the
background rebuild of the daily rows (ADR-0024), the day's refresh that ends with
it, and the one-off rebuild of the derived state of every portfolio.

A request never waits for the market-data provider: it reads the stored history
and schedules these as background tasks. Each takes the `SessionScope` to run in
(default: the real one), so tests and a future CLI driver share the functions.

Run the one-off rebuild once after the migration that added the FIFO lots
(business ADR-0002): positions stored before it have no cost from lots yet and are
valued at their average until their portfolio is rebuilt. Idempotent.

    python -m app.modules.portfolios.entrypoints
"""

import logging
from threading import Lock

from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.dependencies import SessionScope, session_scope
from app.modules.assets import entrypoints as assets_entrypoints
from app.modules.portfolios.wiring import (
    build_market_change_service,
    build_operation_service,
    build_snapshot_service,
)

logger = logging.getLogger(__name__)

# Owners (`None`: every owner) whose rebuild is running in this process, and the
# ones asked again meanwhile. A page fires several reads at once and each may
# schedule a rebuild: one run per owner is enough, but a write that lands after the
# running one has read the portfolio must not be lost, so a second request makes the
# run go round once more instead of being dropped.
_running: set[int | None] = set()
_again: set[int | None] = set()
_lock = Lock()


def refresh_snapshots(
    owner_id: int | None = None, scope: SessionScope = session_scope
) -> int | None:
    """Rebuild the stale daily rows of `owner_id`'s portfolios (every owner's when
    `None`), storing the provider's closes of the days built first; returns how
    many portfolios are current afterwards, `None` when a rebuild for the same
    owner is already running (it will go round again, so the request is not lost).

    Manual price and rate corrections are turned into stale marks first
    (ADR-0016 item 4); a failure there is logged and the rebuild goes on."""
    with _lock:
        if owner_id in _running:
            _again.add(owner_id)
            return None
        _running.add(owner_id)
    try:
        while True:
            with scope() as session:
                _mark_market_changes(session)
                current = build_snapshot_service(session).refresh_stale(owner_id)
            with _lock:
                if owner_id not in _again:
                    return current
                _again.discard(owner_id)
    finally:
        with _lock:
            _running.discard(owner_id)
            _again.discard(owner_id)


def _mark_market_changes(session: Session) -> None:
    try:
        build_market_change_service(session).rebuild_dirty()
    except SQLAlchemyError:
        logger.warning("Market changes not turned into marks", exc_info=True)


def daily_refresh(scope: SessionScope = session_scope) -> None:
    """The day's market-data refresh (ADR-0017), then the daily rows of every
    portfolio - built on the prices that refresh has just stored."""
    assets_entrypoints.daily_refresh(scope)
    refresh_snapshots(None, scope)


def rebuild_all_portfolios(scope: SessionScope = session_scope) -> int:
    """Rebuild cash, positions and FIFO lots of every portfolio from its operations;
    returns how many were rebuilt."""
    with scope() as session:
        return build_operation_service(session).rebuild_all()


if __name__ == "__main__":
    print(f"Rebuilt {rebuild_all_portfolios()} portfolios")

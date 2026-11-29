"""Operations on `portfolios` that run outside an HTTP request (ADR-0002): the
background rebuild of the daily rows (ADR-0024) and the day's refresh that ends
with it.

A request never waits for the market-data provider: it reads the stored history
and schedules these as background tasks. Each takes the `SessionScope` to run in
(default: the real one), so tests and a future CLI driver share the functions.
"""

import logging
from threading import Lock

from app.core.dependencies import SessionScope, session_scope
from app.modules.assets import entrypoints as assets_entrypoints
from app.modules.portfolios.wiring import build_snapshot_service

logger = logging.getLogger(__name__)

# Owners (`None`: every owner) whose rebuild is running in this process. A read
# that finds the rows stale schedules a rebuild, and a page fires several reads
# at once: one run per owner is enough, the others would only fetch the same
# closes again.
_running: set[int | None] = set()
_running_lock = Lock()


def refresh_snapshots(
    owner_id: int | None = None, scope: SessionScope = session_scope
) -> int | None:
    """Rebuild the stale daily rows of `owner_id`'s portfolios (every owner's when
    `None`), storing the provider's closes of the days built first; returns how
    many portfolios are current afterwards, `None` when a rebuild for the same
    owner is already running."""
    with _running_lock:
        if owner_id in _running:
            return None
        _running.add(owner_id)
    try:
        with scope() as session:
            return build_snapshot_service(session).refresh_stale(owner_id)
    finally:
        with _running_lock:
            _running.discard(owner_id)


def daily_refresh(scope: SessionScope = session_scope) -> None:
    """The day's market-data refresh (ADR-0017), then the daily rows of every
    portfolio - built on the prices that refresh has just stored."""
    assets_entrypoints.daily_refresh(scope)
    refresh_snapshots(None, scope)

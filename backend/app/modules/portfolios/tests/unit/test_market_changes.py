"""`MarketChangeService` - manual price and rate corrections become stale marks
(ADR-0016 item 4) with mocked repositories."""

from datetime import UTC, date, datetime, timedelta
from functools import partial
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from app.infrastructure.sql.repository import SQLRepository
from app.modules.portfolios.services.market_changes import MarketChangeService

NOW = datetime(2026, 12, 1, 12, tzinfo=UTC)
OLD = NOW - timedelta(minutes=5)


def _price(change_id: int, asset_id: int, day: date, at: datetime = OLD):
    return SimpleNamespace(
        id=change_id,
        kind="price",
        asset_id=asset_id,
        from_currency_id=None,
        to_currency_id=None,
        changed_from=day,
        recorded_at=at,
    )


def _rate(change_id: int, from_id: int, to_id: int, day: date, at: datetime = OLD):
    return SimpleNamespace(
        id=change_id,
        kind="fx",
        asset_id=None,
        from_currency_id=from_id,
        to_currency_id=to_id,
        changed_from=day,
        recorded_at=at,
    )


class Log:
    """The correction log and the cursor, in memory."""

    def __init__(self, changes: list[SimpleNamespace]) -> None:
        self.changes = changes
        self.position = 0
        self.transactions = 0

    def list_after(self, after_id: int, limit: int) -> list[SimpleNamespace]:
        return [c for c in self.changes if c.id > after_id][:limit]


@pytest.fixture
def parts() -> SimpleNamespace:
    session = MagicMock()
    log = Log([])
    cursor = MagicMock()
    cursor.commit = session.commit
    cursor.rollback = session.rollback
    cursor.transaction = partial(SQLRepository.transaction, cursor)
    cursor.lock.side_effect = lambda: SimpleNamespace(last_change_id=log.position)
    cursor.current.side_effect = lambda: log.position
    cursor.advance.side_effect = lambda value: setattr(log, "position", value)
    portfolios = MagicMock()
    operations = MagicMock()
    operations.portfolio_ids_with_asset.side_effect = lambda asset_id: {
        1: [10, 11],
        2: [11],
    }.get(asset_id, [])
    operations.portfolio_ids_with_currency_pair.return_value = [12]
    changes = MagicMock()
    changes.list_after.side_effect = log.list_after
    changes.latest_id.side_effect = lambda: max((c.id for c in log.changes), default=0)
    service = MarketChangeService(
        cursor, portfolios, operations, changes, now=lambda: NOW
    )
    return SimpleNamespace(
        service=service,
        log=log,
        portfolios=portfolios,
        operations=operations,
        session=session,
        cursor=cursor,
    )


def _marks(parts: SimpleNamespace) -> dict[date, list[int]]:
    return {
        call.args[1]: sorted(call.args[0])
        for call in parts.portfolios.mark_dirty_from.call_args_list
    }


def test_rebuild_dirty_marks_portfolios_from_earliest_change(
    parts: SimpleNamespace,
) -> None:
    parts.log.changes[:] = [
        _price(1, 1, date(2026, 11, 20)),
        _price(2, 1, date(2026, 11, 5)),
        _price(3, 2, date(2026, 11, 9)),
        _price(4, 99, date(2026, 11, 1)),  # nobody trades it
    ]

    marked = parts.service.rebuild_dirty()

    # Portfolio 10 trades only asset 1 (earliest 5 Nov); 11 trades 1 and 2.
    assert _marks(parts) == {date(2026, 11, 5): [10, 11]}
    assert marked == 2
    assert parts.log.position == 4
    parts.session.commit.assert_called_once()


def test_a_rate_change_marks_the_portfolios_of_the_pair(parts: SimpleNamespace) -> None:
    parts.log.changes[:] = [_rate(1, 5, 6, date(2026, 11, 3))]

    parts.service.rebuild_dirty()

    parts.operations.portfolio_ids_with_currency_pair.assert_called_once_with(5, 6)
    assert _marks(parts) == {date(2026, 11, 3): [12]}


def test_rebuild_dirty_is_idempotent_and_advances_cursor(
    parts: SimpleNamespace,
) -> None:
    parts.log.changes[:] = [
        _price(1, 1, date(2026, 11, 5)),
        _price(2, 2, date(2026, 11, 6)),
    ]

    first = parts.service.rebuild_dirty()
    parts.portfolios.mark_dirty_from.reset_mock()
    second = parts.service.rebuild_dirty()

    assert first == 2
    assert second == 0
    parts.portfolios.mark_dirty_from.assert_not_called()
    assert parts.log.position == 2


def test_rebuild_dirty_processes_all_batches(parts: SimpleNamespace) -> None:
    parts.log.changes[:] = [_price(i, 1, date(2026, 11, i)) for i in range(1, 6)]

    parts.service.rebuild_dirty(batch_size=2)

    assert parts.log.position == 5
    # Three batches (2 + 2 + 1), each its own transaction.
    assert parts.session.commit.call_count == 3


def test_a_batch_that_ends_exactly_on_the_limit_is_followed_by_an_empty_one(
    parts: SimpleNamespace,
) -> None:
    parts.log.changes[:] = [_price(i, 1, date(2026, 11, i)) for i in (1, 2)]

    parts.service.rebuild_dirty(batch_size=2)

    assert parts.log.position == 2
    assert parts.session.commit.call_count == 2


def test_a_change_younger_than_the_grace_is_left_for_later(
    parts: SimpleNamespace,
) -> None:
    parts.log.changes[:] = [
        _price(1, 1, date(2026, 11, 5)),
        _price(2, 2, date(2026, 11, 6), at=NOW - timedelta(seconds=1)),
        _price(3, 1, date(2026, 11, 7)),  # old, but behind a young one
    ]

    parts.service.rebuild_dirty()

    assert parts.log.position == 1
    assert parts.service.has_pending() is True


def test_has_pending_follows_the_cursor(parts: SimpleNamespace) -> None:
    assert parts.service.has_pending() is False
    parts.log.changes[:] = [_price(1, 1, date(2026, 11, 5))]
    assert parts.service.has_pending() is True

    parts.service.rebuild_dirty()

    assert parts.service.has_pending() is False


def test_a_failed_batch_rolls_back_and_moves_nothing(parts: SimpleNamespace) -> None:
    parts.log.changes[:] = [_price(1, 1, date(2026, 11, 5))]
    parts.portfolios.mark_dirty_from.side_effect = RuntimeError("db")

    with pytest.raises(RuntimeError):
        parts.service.rebuild_dirty()

    parts.session.rollback.assert_called_once()
    assert parts.log.position == 0

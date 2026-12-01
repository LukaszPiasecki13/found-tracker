"""The background jobs a request starts but never waits for (ADR-0017,
ADR-0024): the triggers in `dependencies.py` and the entrypoints they queue."""

from collections.abc import Generator
from contextlib import contextmanager
from datetime import date
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi import BackgroundTasks
from sqlalchemy.exc import OperationalError

from app.modules.portfolios import dependencies, entrypoints

TODAY = date(2026, 11, 28)


@pytest.fixture(autouse=True)
def utc_today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(dependencies, "utc_today", lambda: TODAY)


@contextmanager
def _scope() -> Generator[MagicMock]:
    yield MagicMock()


def test_the_first_request_of_the_day_queues_the_refresh() -> None:
    tasks, service = BackgroundTasks(), MagicMock()
    service.claim.return_value = True

    dependencies.start_daily_refresh(tasks, service)

    service.claim.assert_called_once_with(TODAY)
    assert [task.func for task in tasks.tasks] == [entrypoints.daily_refresh]


def test_a_claimed_day_queues_nothing() -> None:
    tasks, service = BackgroundTasks(), MagicMock()
    service.claim.return_value = False

    dependencies.start_daily_refresh(tasks, service)

    assert tasks.tasks == []


def test_a_write_queues_the_rebuild_of_the_callers_rows() -> None:
    tasks = BackgroundTasks()

    dependencies.schedule_snapshot_refresh(tasks, SimpleNamespace(id=7))  # type: ignore[arg-type]

    [task] = tasks.tasks
    assert task.func is entrypoints.refresh_snapshots
    assert task.args == (7,)


@pytest.fixture(autouse=True)
def market_changes(monkeypatch: pytest.MonkeyPatch) -> MagicMock:
    service = MagicMock()
    monkeypatch.setattr(entrypoints, "build_market_change_service", lambda _: service)
    return service


def test_refresh_snapshots_rebuilds_through_the_snapshot_service(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    service = MagicMock()
    service.refresh_stale.return_value = 2
    monkeypatch.setattr(entrypoints, "build_snapshot_service", lambda _: service)

    assert entrypoints.refresh_snapshots(7, _scope) == 2

    service.refresh_stale.assert_called_once_with(7)


def test_a_request_during_a_rebuild_makes_it_go_round_once_more(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    nested: list[int | None] = []
    runs: list[int | None] = []
    service = MagicMock()

    def refresh_stale(owner_id: int | None) -> int:
        runs.append(owner_id)
        if len(runs) == 1:
            # A write schedules the same owner while this run is still going.
            nested.append(entrypoints.refresh_snapshots(owner_id, _scope))
        return len(runs)

    service.refresh_stale.side_effect = refresh_stale
    monkeypatch.setattr(entrypoints, "build_snapshot_service", lambda _: service)

    assert entrypoints.refresh_snapshots(7, _scope) == 2

    # The nested request was not run on top, and not lost either.
    assert nested == [None]
    assert runs == [7, 7]
    # Released afterwards: the next run goes ahead once.
    assert entrypoints.refresh_snapshots(7, _scope) == 3


def test_a_failed_rebuild_releases_the_owner(monkeypatch: pytest.MonkeyPatch) -> None:
    service = MagicMock()
    service.refresh_stale.side_effect = [RuntimeError("boom"), 1]
    monkeypatch.setattr(entrypoints, "build_snapshot_service", lambda _: service)

    with pytest.raises(RuntimeError):
        entrypoints.refresh_snapshots(7, _scope)

    assert entrypoints.refresh_snapshots(7, _scope) == 1


def test_the_daily_refresh_ends_with_every_portfolios_rows(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[str] = []
    monkeypatch.setattr(
        entrypoints.assets_entrypoints,
        "daily_refresh",
        lambda scope: calls.append("market data"),
    )
    monkeypatch.setattr(
        entrypoints,
        "refresh_snapshots",
        lambda owner_id, scope: calls.append(f"rows of {owner_id}"),
    )

    entrypoints.daily_refresh(_scope)

    assert calls == ["market data", "rows of None"]


def test_refresh_snapshots_runs_rebuild_dirty_first(
    monkeypatch: pytest.MonkeyPatch, market_changes: MagicMock
) -> None:
    order = MagicMock()
    snapshots = MagicMock()
    order.attach_mock(market_changes.rebuild_dirty, "rebuild_dirty")
    order.attach_mock(snapshots.refresh_stale, "refresh_stale")
    monkeypatch.setattr(entrypoints, "build_snapshot_service", lambda _: snapshots)

    entrypoints.refresh_snapshots(7, _scope)

    assert [call[0] for call in order.mock_calls] == ["rebuild_dirty", "refresh_stale"]


def test_refresh_snapshots_continues_when_rebuild_dirty_fails(
    monkeypatch: pytest.MonkeyPatch, market_changes: MagicMock
) -> None:
    snapshots = MagicMock()
    snapshots.refresh_stale.return_value = 3
    market_changes.rebuild_dirty.side_effect = OperationalError("x", {}, Exception())
    monkeypatch.setattr(entrypoints, "build_snapshot_service", lambda _: snapshots)

    assert entrypoints.refresh_snapshots(7, _scope) == 3

    snapshots.refresh_stale.assert_called_once_with(7)

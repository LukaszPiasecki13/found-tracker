"""`start_daily_refresh`: the one HTTP trigger of the day's refresh (ADR-0017),
shared by the read endpoints instead of a copy in each router."""

from datetime import date
from unittest.mock import MagicMock

import pytest
from fastapi import BackgroundTasks

from app.modules.assets import dependencies, entrypoints

TODAY = date(2026, 11, 28)


@pytest.fixture(autouse=True)
def utc_today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(dependencies, "utc_today", lambda: TODAY)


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

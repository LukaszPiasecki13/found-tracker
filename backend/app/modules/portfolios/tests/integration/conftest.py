"""Integration tests of `portfolios` never reach the network: a write schedules
the background rebuild of the daily rows, which stores the provider's price
history first (ADR-0024), so every test gets an empty fake provider unless it
installs its own. A read can also trigger `daily_refresh()` as a background
task (ADR-0017), which touches the bond data provider too - stubbed here for
the same reason.

The background rebuild runs in the test's session: its own `session_scope`
would open another connection, which cannot see the test's uncommitted rows."""

import os
import time
from collections.abc import Generator
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any

import pytest
from sqlalchemy import event
from sqlalchemy.orm import Session

from app.modules.assets import wiring as assets_wiring
from app.modules.assets.tests.fakes import FakeBondDataProvider, FakeMarketDataProvider
from app.modules.portfolios import entrypoints as portfolios_entrypoints


@pytest.fixture(autouse=True)
def _offline_market_data(monkeypatch: pytest.MonkeyPatch) -> FakeMarketDataProvider:
    provider = FakeMarketDataProvider()
    monkeypatch.setattr(assets_wiring, "build_market_data_provider", lambda: provider)
    return provider


@pytest.fixture(autouse=True)
def _offline_bond_data(monkeypatch: pytest.MonkeyPatch) -> FakeBondDataProvider:
    provider = FakeBondDataProvider()
    monkeypatch.setattr(assets_wiring, "build_bond_data_provider", lambda: provider)
    return provider


@pytest.fixture(autouse=True)
def _background_rebuild_in_test_session(
    monkeypatch: pytest.MonkeyPatch, integration_session: Session
) -> None:
    @contextmanager
    def scope() -> Generator[Session]:
        yield integration_session

    rebuild = portfolios_entrypoints.refresh_snapshots

    def in_test_session(owner_id: int | None = None, *_: object) -> int | None:
        return rebuild(owner_id, scope)

    monkeypatch.setattr(portfolios_entrypoints, "refresh_snapshots", in_test_session)


_COUNTED_VERBS = ("SELECT", "INSERT", "UPDATE", "DELETE", "WITH")


@dataclass
class QueryCounter:
    """Statements the database received since the last `reset`. Session plumbing
    (`SET`, `SAVEPOINT`, `RELEASE`, `ROLLBACK`) is not a query of the code under
    test and is not counted. `QUERY_LATENCY_MS` delays every counted statement,
    which stands in for a remote database."""

    count: int = 0
    statements: list[str] = field(default_factory=list)

    def reset(self) -> None:
        self.count = 0
        self.statements.clear()

    def record(self, statement: str) -> None:
        if not statement.lstrip().upper().startswith(_COUNTED_VERBS):
            return
        self.count += 1
        self.statements.append(statement)
        latency = os.environ.get("QUERY_LATENCY_MS")
        if latency:
            time.sleep(float(latency) / 1000)


@pytest.fixture
def query_counter(integration_session: Session) -> Generator[QueryCounter]:
    counter = QueryCounter()
    connection = integration_session.connection()

    def before_cursor_execute(
        _conn: Any,
        _cursor: Any,
        statement: str,
        _parameters: Any,
        _context: Any,
        _executemany: bool,
    ) -> None:
        counter.record(statement)

    event.listen(connection, "before_cursor_execute", before_cursor_execute)
    try:
        yield counter
    finally:
        event.remove(connection, "before_cursor_execute", before_cursor_execute)

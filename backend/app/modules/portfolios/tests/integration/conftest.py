"""Integration tests of `portfolios` never reach the network: a write schedules
the background rebuild of the daily rows, which stores the provider's price
history first (ADR-0024), so every test gets an empty fake provider unless it
installs its own. A read can also trigger `daily_refresh()` as a background
task (ADR-0017), which touches the bond data provider too - stubbed here for
the same reason.

The background rebuild runs in the test's session: its own `session_scope`
would open another connection, which cannot see the test's uncommitted rows."""

from collections.abc import Generator
from contextlib import contextmanager

import pytest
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

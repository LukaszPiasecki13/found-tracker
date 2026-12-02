"""Query budgets of the two slow reads: `GET /portfolios/account-vectors` and
`GET /portfolios/`. The cost of both is the number of statements sent to the
database (each one is a round trip to a remote server), so the tests count them
instead of timing them."""

import os
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.conftest import IntegrationData
from app.core.utils import utc_today
from app.modules.assets import entrypoints as assets_entrypoints
from app.modules.assets import wiring as assets_wiring
from app.modules.assets.models import Asset, AssetClass, Currency
from app.modules.assets.tests.fakes import FakeMarketDataProvider
from app.modules.core_data.models.user import User
from app.modules.portfolios import wiring as portfolios_wiring
from app.modules.portfolios.models import Portfolio
from app.modules.portfolios.tests.integration.conftest import QueryCounter

D = Decimal
FIRST = date(2025, 1, 2)
# Over fresh stored rows (ADR-0025): the user, the day's job claim, the operations
# check, the account currency, the portfolios, the correction log and its cursor, the
# operations with their assets, the latest rows, the stored days and the latest
# quotes - a fixed set, nothing per portfolio or per asset.
ACCOUNT_VECTORS_BUDGET = 13
PORTFOLIO_VECTORS_BUDGET = 12
# `GET /portfolios/` over settled rows: a fixed set of statements (the portfolios and
# their positions, the currencies, the realized profit, all operations, the quotes,
# the latest rows). Stale rows add one statement per portfolio on top of a fixed part.
LIST_SETTLED_BUDGET = 16
LIST_STALE_FIXED = 19
# `GET /portfolios/account-positions`: the user, the day's job claim, the currencies,
# the portfolios with their positions, the rate history and the realized profit.
ACCOUNT_POSITIONS_BUDGET = 12
# Statement counts of the same reads before the lists were loaded in batches.
# by the number of portfolios the user owns
LIST_SETTLED_BEFORE = {1: 30, 6: 50}
LIST_STALE_BEFORE = {1: 45, 6: 80}


@pytest.fixture(autouse=True)
def _no_background_refresh(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(assets_entrypoints, "daily_refresh", lambda *args, **kw: None)


@pytest.fixture
def provider(monkeypatch: pytest.MonkeyPatch) -> FakeMarketDataProvider:
    fake = FakeMarketDataProvider()
    monkeypatch.setattr(assets_wiring, "build_market_data_provider", lambda: fake)
    return fake


def _when(day: int) -> str:
    return datetime(2025, 1, day, 12, tzinfo=UTC).isoformat()


def _currency(session: Session) -> Currency:
    currency = session.scalar(select(Currency).where(Currency.code == "PLN"))
    if currency is None:
        currency = Currency(code="PLN", exchange_rate=D("0.25"))
        session.add(currency)
        session.flush()
    return currency


def _asset(
    session: Session, data: IntegrationData, currency: Currency, suffix: str
) -> Asset:
    asset_class = session.scalar(select(AssetClass).order_by(AssetClass.id))
    assert asset_class is not None, "the integration database needs an asset class"
    asset = Asset(
        ticker=data.value(suffix)[:20].upper(),
        name=f"Asset {suffix}",
        asset_class_id=asset_class.id,
        currency_id=currency.id,
        current_price=D("110"),
        exchange="",
        sector="",
    )
    session.add(asset)
    session.flush()
    return asset


def _history() -> dict[date, Decimal]:
    closes: dict[date, Decimal] = {}
    day = FIRST
    while day <= utc_today():
        closes[day] = D("100") if day <= date(2025, 1, 10) else D("110")
        day += timedelta(days=1)
    return closes


def _post(
    client: TestClient, headers: dict[str, str], path: str, payload: dict[str, Any]
) -> Any:
    response = client.post(path, headers=headers, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


class Account:
    """A user with `portfolios` portfolios that all hold the same ticker."""

    def __init__(
        self,
        client: TestClient,
        session: Session,
        headers: dict[str, str],
        owner_id: int,
        portfolio_ids: list[int],
        names: list[str] | None = None,
    ) -> None:
        self.client = client
        self.session = session
        self.headers = headers
        self.owner_id = owner_id
        self.portfolio_ids = portfolio_ids
        self.names = names or []

    def account_vectors(self) -> Any:
        response = self.client.get(
            "/portfolios/account-vectors",
            headers=self.headers,
            params={
                "startDate": "2025-01-02",
                "endDate": utc_today().isoformat(),
                "vectors": '["portfolio_value_vector","twr_index_vector"]',
            },
        )
        assert response.status_code == 200, response.text
        return response.json()

    def portfolio_vectors(self, vectors: str | None = None) -> Any:
        response = self.client.get(
            "/portfolios/portfolio-vectors",
            headers=self.headers,
            params={
                "portfolioName": self.names[0],
                "startDate": "2025-01-02",
                "endDate": utc_today().isoformat(),
                "vectors": vectors
                or '["pocket_value_vector","profit_vector","twr_index_vector"]',
            },
        )
        assert response.status_code == 200, response.text
        return response.json()

    def account_positions(self) -> Any:
        response = self.client.get(
            "/portfolios/account-positions", headers=self.headers
        )
        assert response.status_code == 200, response.text
        return response.json()

    def list_portfolios(self) -> Any:
        response = self.client.get("/portfolios/", headers=self.headers)
        assert response.status_code == 200, response.text
        return response.json()

    def settle(self) -> None:
        """Store the daily rows of every portfolio, as the background rebuild does."""
        portfolios_wiring.build_snapshot_service(self.session).refresh_stale(
            self.owner_id
        )
        self.session.expunge_all()

    def make_stale(self) -> None:
        """The state after a back-dated write: rows marked from FIRST on."""
        self.session.execute(
            text(
                "UPDATE portfolios_portfolio SET dirty_from = :day WHERE owner_id = :o"
            ),
            {"day": FIRST, "o": self.owner_id},
        )
        self.session.expunge_all()


@pytest.fixture
def make_account(
    integration_client: TestClient,
    integration_session: Session,
    integration_data: IntegrationData,
    auth_headers: dict[str, str],
    provider: FakeMarketDataProvider,
):
    builds = 0

    def build(portfolios: int) -> Account:
        nonlocal builds
        builds += 1
        tag = f"b{builds}"
        pln = _currency(integration_session)
        user = (
            integration_session.query(User)
            .filter_by(email=f"{integration_data.value('user')}@example.com")
            .one()
        )
        user.base_currency_id = pln.id
        integration_session.flush()
        asset = _asset(integration_session, integration_data, pln, f"{tag}s")
        provider.history[asset.ticker] = _history()
        ids: list[int] = []
        names: list[str] = []
        for index in range(portfolios):
            name = integration_data.value(f"{tag}p{index}")
            names.append(name)
            created = _post(
                integration_client,
                auth_headers,
                "/portfolios/",
                {
                    "name": name,
                    "base_currency_id": pln.id,
                },
            )
            ids.append(created["id"])
            _post(
                integration_client,
                auth_headers,
                "/portfolios/operations",
                {
                    "portfolio_id": created["id"],
                    "operation_type": "deposit",
                    "amount": 1000,
                    "operation_date": _when(2),
                },
            )
            _post(
                integration_client,
                auth_headers,
                "/portfolios/operations",
                {
                    "portfolio_id": created["id"],
                    "operation_type": "buy",
                    "asset_id": asset.id,
                    "quantity": 10,
                    "price": 100,
                    "operation_date": _when(3),
                },
            )
        integration_session.flush()
        integration_session.expunge_all()
        return Account(
            integration_client, integration_session, auth_headers, user.id, ids, names
        )

    return build


def test_query_counter_counts_statements_and_ignores_set_local(
    integration_session: Session, query_counter: QueryCounter
) -> None:
    integration_session.execute(text("SELECT 1"))
    integration_session.execute(text("SELECT 2"))
    integration_session.execute(text("SET LOCAL statement_timeout = 0"))
    integration_session.execute(text("SAVEPOINT counter_probe"))
    integration_session.execute(text("RELEASE SAVEPOINT counter_probe"))

    assert query_counter.count == 2

    query_counter.reset()

    assert query_counter.count == 0
    assert query_counter.statements == []


def test_record_baseline_query_counts(
    make_account, query_counter: QueryCounter, integration_session: Session
) -> None:
    target = os.environ.get("QUERY_BASELINE_FILE")
    if not target:
        pytest.skip("QUERY_BASELINE_FILE is not set")

    rows: list[str] = []

    def measure(label: str, call: Any) -> None:
        query_counter.reset()
        call()
        rows.append(f"| {label} | {query_counter.count} |")

    for portfolios in (1, 3):
        account = make_account(portfolios)
        account.account_vectors()  # first read stores the provider's history
        account.session.expunge_all()
        measure(
            f"account-vectors, {portfolios} portfolio(s), one ticker",
            account.account_vectors,
        )
    for portfolios in (1, 5):
        account = make_account(portfolios)
        account.settle()
        measure(
            f"GET /portfolios/, {portfolios} portfolio(s), settled",
            account.list_portfolios,
        )
        account.make_stale()
        measure(
            f"GET /portfolios/, {portfolios} portfolio(s), stale",
            account.list_portfolios,
        )

    out = Path(target)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(
        "# Query counts\n\n| Scenario | Statements |\n|---|---|\n"
        + "\n".join(rows)
        + "\n",
        encoding="utf-8",
    )
    assert Portfolio  # the measured model is loaded


def _measure(counter: QueryCounter, call: Any) -> tuple[Any, int]:
    counter.reset()
    result = call()
    return result, counter.count


def test_account_vectors_query_count_is_independent_of_portfolio_count(
    make_account, query_counter: QueryCounter
) -> None:
    counts = []
    for portfolios in (1, 3):
        account = make_account(portfolios)
        account.account_vectors()  # first read stores the provider's history
        account.session.expunge_all()
        _, count = _measure(query_counter, account.account_vectors)
        counts.append(count)

    assert counts[0] == counts[1]
    # The user, the day's job claim, the operations with their assets and
    # portfolios, the account currency, the traded assets, their closes and
    # their latest quotes: a fixed set, nothing per portfolio.
    assert counts[1] <= ACCOUNT_VECTORS_BUDGET


def test_portfolio_vectors_stored_query_budget(
    make_account, query_counter: QueryCounter
) -> None:
    counts = []
    for portfolios in (1, 3):
        account = make_account(portfolios)
        account.settle()
        account.portfolio_vectors()  # the first request of the day starts its refresh
        account.session.expunge_all()
        body, count = _measure(query_counter, account.portfolio_vectors)
        counts.append(count)
        assert body["pocket_value_vector"][-1] == pytest.approx(1100.0)

    # Nothing per portfolio: the rows are read for all of them at once.
    assert counts[0] == counts[1]
    assert counts[1] <= PORTFOLIO_VECTORS_BUDGET


def test_portfolio_list_query_count_is_constant(
    make_account, query_counter: QueryCounter
) -> None:
    counts = []
    owned = 0
    for portfolios in (1, 5):
        account = make_account(portfolios)
        owned += portfolios  # the same user owns the portfolios of both rounds
        account.settle()
        account.list_portfolios()  # the first request of the day starts its refresh
        account.session.expunge_all()
        body, count = _measure(query_counter, account.list_portfolios)
        counts.append(count)
        assert len(body) == owned
        assert {item["return_method"] for item in body} == {"daily_pp_v1"}
        assert [item["total_return_pct"] for item in body] == [
            pytest.approx(10)
        ] * owned
        assert not any(item["return_pending"] for item in body)

    assert counts[0] == counts[1]
    assert counts[1] <= LIST_SETTLED_BUDGET
    assert counts[1] < LIST_SETTLED_BEFORE[owned]


def test_portfolio_list_stale_rows_stay_within_budget(
    make_account, query_counter: QueryCounter
) -> None:
    """Rows marked stale are completed in memory per portfolio, so the count may
    grow with the stale portfolios, by one query each at most."""
    owned = 0
    for portfolios in (1, 5):
        account = make_account(portfolios)
        owned += portfolios  # the same user owns the portfolios of both rounds
        account.settle()
        account.list_portfolios()
        account.make_stale()
        body, count = _measure(query_counter, account.list_portfolios)

        assert [item["total_return_pct"] for item in body] == [
            pytest.approx(10)
        ] * owned
        assert count <= LIST_STALE_FIXED + owned
        assert count < LIST_STALE_BEFORE[owned]


def test_account_positions_query_count_is_independent_of_portfolio_count(
    make_account, query_counter: QueryCounter
) -> None:
    counts = []
    for portfolios in (2, 5):
        account = make_account(portfolios)
        account.account_positions()  # the first request of the day starts its refresh
        account.session.expunge_all()
        body, count = _measure(query_counter, account.account_positions)
        counts.append(count)
        assert body["positions"]
    # Nothing per portfolio or per asset; the only lock is the day's job claim, never
    # a portfolio row (a rebuild's lock must not wait on a read).
    assert counts[0] == counts[1]
    assert counts[1] <= ACCOUNT_POSITIONS_BUDGET
    locking = [s for s in query_counter.statements if "FOR UPDATE" in s]
    assert not any("portfolios_portfolio" in statement for statement in locking)

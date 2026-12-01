"""The stored chart series end to end (ADR-0025): real HTTP, real database, a faked
market. The vectors a fresh portfolio serves from `portfolios_daily` equal the ones
`VectorCalculator` computes; a back-dated operation or a manual price marks the
portfolio and the rebuild brings the series back to a full recalculation; a
portfolio of an older series version is rebuilt; nobody reads another owner's
portfolio."""

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.conftest import IntegrationData
from app.core.config import get_settings
from app.core.utils import utc_today
from app.modules.assets import entrypoints as assets_entrypoints
from app.modules.assets import wiring as assets_wiring
from app.modules.assets.models import Asset, AssetClass, Currency
from app.modules.assets.tests.fakes import FakeMarketDataProvider
from app.modules.portfolios import entrypoints
from app.modules.portfolios import wiring as portfolios_wiring
from app.modules.portfolios.domain import SERIES_VERSION
from app.modules.portfolios.models import Portfolio, PortfolioDaily
from app.modules.portfolios.schemas.metrics import PortfolioVectorsQuery
from app.modules.portfolios.services import market_changes
from app.modules.portfolios.services.stored_vectors import STORED_VECTOR_KEYS

D = Decimal
FIRST = date(2025, 1, 2)
KEYS = list(STORED_VECTOR_KEYS)


@pytest.fixture(autouse=True)
def _no_background_refresh(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(assets_entrypoints, "daily_refresh", lambda *args, **kw: None)
    # A correction is read at once, not after the grace that protects a cursor.
    monkeypatch.setattr(market_changes, "_GRACE", timedelta(0))


@pytest.fixture
def provider(monkeypatch: pytest.MonkeyPatch) -> FakeMarketDataProvider:
    fake = FakeMarketDataProvider()
    monkeypatch.setattr(assets_wiring, "build_market_data_provider", lambda: fake)
    return fake


def _when(day: int) -> str:
    return datetime(2025, 1, day, 12, tzinfo=UTC).isoformat()


def _currency(session: Session, code: str) -> Currency:
    currency = session.scalar(select(Currency).where(Currency.code == code))
    if currency is None:
        currency = Currency(code=code, exchange_rate=D("1"))
        session.add(currency)
        session.flush()
    return currency


def _asset(
    session: Session, data: IntegrationData, currency: Currency, suffix: str
) -> Asset:
    asset_class = session.scalar(select(AssetClass).order_by(AssetClass.id))
    assert asset_class is not None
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


def _closes(low: str, high: str) -> dict[date, Decimal]:
    """`low` until 10 January 2025, `high` from the 11th on, every day to today."""
    closes: dict[date, Decimal] = {}
    day = FIRST
    while day <= utc_today() + timedelta(days=1):
        closes[day] = D(low) if day <= date(2025, 1, 10) else D(high)
        day += timedelta(days=1)
    return closes


class Scenario:
    """A user with one portfolio: PLN cash, a PLN asset and a USD one."""

    def __init__(
        self,
        client: TestClient,
        session: Session,
        headers: dict[str, str],
        provider: FakeMarketDataProvider,
        data: IntegrationData,
    ) -> None:
        self.client, self.session, self.headers = client, session, headers
        self.provider = provider
        pln, usd = _currency(session, "PLN"), _currency(session, "USD")
        self.pln_asset = _asset(session, data, pln, "pln")
        self.usd_asset = _asset(session, data, usd, "usd")
        provider.history[self.pln_asset.ticker] = _closes("100", "110")
        provider.history[self.usd_asset.ticker] = _closes("50", "55")
        provider.fx_history[("USD", "PLN")] = {
            day: D("4") if day <= date(2025, 1, 10) else D("4.2")
            for day in _closes("1", "1")
        }
        self.name = data.value("series")
        self.portfolio_id = self.post(
            "/portfolios/", {"name": self.name, "base_currency_id": pln.id}
        )["id"]
        self.owner_id = session.scalar(
            select(Portfolio.owner_id).where(Portfolio.id == self.portfolio_id)
        )
        self.operation("deposit", 2, amount=10000, fee=1)
        self.operation("buy", 3, asset=self.pln_asset, quantity=10, price=100, fee=5)
        self.operation(
            "buy", 4, asset=self.usd_asset, quantity=20, price=50, fx_rate=4, fee=2
        )
        self.operation("dividend", 6, asset=self.pln_asset, amount=20, fee=1)
        self.operation("sell", 9, asset=self.pln_asset, quantity=3, price=105, fee=1)

    def post(self, path: str, payload: dict[str, Any]) -> Any:
        response = self.client.post(path, headers=self.headers, json=payload)
        assert response.status_code == 201, response.text
        return response.json()

    def operation(
        self, kind: str, day: int, asset: Asset | None = None, **fields: Any
    ) -> Any:
        payload: dict[str, Any] = {
            "portfolio_id": self.portfolio_id,
            "operation_type": kind,
            "operation_date": _when(day),
            **fields,
        }
        if asset is not None:
            payload["asset_id"] = asset.id
        return self.post("/portfolios/operations", payload)

    def settle(self) -> None:
        """What the background rebuild does: marks from corrections, then the rows."""
        entrypoints.refresh_snapshots(self.owner_id)
        self.session.expunge_all()

    def vectors(self, keys: list[str] | None = None) -> dict[str, Any]:
        response = self.client.get(
            "/portfolios/portfolio-vectors",
            headers=self.headers,
            params={
                "portfolioName": self.name,
                "startDate": "2025-01-02",
                "endDate": utc_today().isoformat(),
                "vectors": str(keys or KEYS).replace("'", '"'),
            },
        )
        assert response.status_code == 200, response.text
        body: dict[str, Any] = response.json()
        return body

    def calculated(self, keys: list[str] | None = None) -> dict[str, Any]:
        """The same request answered by the calculator alone."""
        service = portfolios_wiring.build_metrics_service(self.session)
        service._reader = None
        query = PortfolioVectorsQuery.model_validate(
            {
                "portfolioName": self.name,
                "startDate": "2025-01-02",
                "endDate": utc_today().isoformat(),
                "vectors": str(keys or KEYS).replace("'", '"'),
            }
        )
        owner = self.owner_id
        body: dict[str, Any] = service.portfolio_vectors(
            owner, query
        ).response.model_dump(mode="json")
        return body

    def portfolio(self) -> Portfolio:
        self.session.expire_all()
        return self.session.get_one(Portfolio, self.portfolio_id)


@pytest.fixture
def scenario(
    integration_client: TestClient,
    integration_session: Session,
    integration_data: IntegrationData,
    auth_headers: dict[str, str],
    provider: FakeMarketDataProvider,
) -> Scenario:
    return Scenario(
        integration_client,
        integration_session,
        auth_headers,
        provider,
        integration_data,
    )


def _assert_same(stored: dict[str, Any], calculated: dict[str, Any]) -> None:
    assert stored["date"] == calculated["date"]
    for key in KEYS:
        tolerance = (
            {"abs": 1e-4} if key == "xirr_vector" else {"abs": 1e-6, "rel": 1e-8}
        )
        assert stored[key] == pytest.approx(
            calculated[key], nan_ok=True, **tolerance
        ), key


def test_stored_series_equal_vector_calculator(scenario: Scenario) -> None:
    scenario.settle()

    stored = scenario.vectors()

    portfolio = scenario.portfolio()
    assert portfolio.series_version == SERIES_VERSION
    assert portfolio.dirty_from is None
    _assert_same(stored, scenario.calculated())
    # Real numbers, not an empty chart.
    assert stored["pocket_value_vector"][-1] > 9000


def test_a_partial_range_in_the_middle_equals_the_calculator(
    scenario: Scenario,
) -> None:
    scenario.settle()
    response = scenario.client.get(
        "/portfolios/portfolio-vectors",
        headers=scenario.headers,
        params={
            "portfolioName": scenario.name,
            "startDate": "2025-01-04",  # a Saturday
            "endDate": "2025-01-12",
            "vectors": '["pocket_value_vector","profit_vector","twr_index_vector"]',
        },
    )
    assert response.status_code == 200, response.text
    service = portfolios_wiring.build_metrics_service(scenario.session)
    service._reader = None
    query = PortfolioVectorsQuery.model_validate(
        {
            "portfolioName": scenario.name,
            "startDate": "2025-01-04",
            "endDate": "2025-01-12",
            "vectors": '["pocket_value_vector","profit_vector","twr_index_vector"]',
        }
    )

    expected = service.portfolio_vectors(scenario.owner_id, query).response.model_dump(
        mode="json"
    )

    for key in ("pocket_value_vector", "profit_vector", "twr_index_vector"):
        assert response.json()[key] == pytest.approx(expected[key], abs=1e-6, rel=1e-8)


def test_fresh_portfolio_vectors_with_failing_provider_stub(
    scenario: Scenario,
) -> None:
    scenario.settle()
    scenario.vectors()  # the first request of the day starts the day's refresh
    scenario.provider.failing.update(
        {scenario.pln_asset.ticker, scenario.usd_asset.ticker, "USD", "PLN"}
    )
    calls = list(scenario.provider.calls)

    stored = scenario.vectors()

    assert stored["pocket_value_vector"][-1] > 9000
    assert scenario.provider.calls == calls  # the provider was never asked
    # The keys the rows cannot answer are another matter: this one needs prices.
    assert "assets" not in stored


def test_backdated_operation_rebuild_equals_full_recalculation(
    scenario: Scenario, monkeypatch: pytest.MonkeyPatch
) -> None:
    scenario.settle()
    before = scenario.vectors()
    rebuild = entrypoints.refresh_snapshots
    scheduled: list[int | None] = []
    monkeypatch.setattr(
        entrypoints, "refresh_snapshots", lambda owner=None, *_: scheduled.append(owner)
    )

    # A deposit on 2 January, back-dated before the existing history.
    scenario.operation("deposit", 2, amount=700)

    assert scenario.portfolio().dirty_from == date(2025, 1, 2)
    stale = scenario.vectors()  # the calculator answers, a rebuild is scheduled
    assert stale["net_deposits_vector"][0] == before["net_deposits_vector"][0] + 700
    assert scheduled == [scenario.owner_id, scenario.owner_id]
    rebuild(scenario.owner_id)
    scenario.session.expunge_all()
    assert scenario.portfolio().dirty_from is None
    _assert_same(scenario.vectors(), scenario.calculated())
    rows = scenario.session.scalars(
        select(PortfolioDaily).where(
            PortfolioDaily.portfolio_id == scenario.portfolio_id
        )
    ).all()
    assert rows
    assert all(row.holdings_value is not None for row in rows)


def test_a_back_dated_split_rebuild_equals_full_recalculation(
    scenario: Scenario,
) -> None:
    scenario.settle()

    scenario.operation("split", 5, asset=scenario.pln_asset, ratio=2)

    scenario.vectors()  # schedules the rebuild
    _assert_same(scenario.vectors(), scenario.calculated())


def test_manual_price_backdated_marks_portfolio_and_rebuild_corrects_series(
    scenario: Scenario,
) -> None:
    scenario.settle()
    before = scenario.vectors()
    prices = assets_wiring.build_price_service(scenario.session)

    prices.set_manual_price(scenario.pln_asset.id, date(2025, 1, 8), D("150"))
    scenario.settle()

    assert scenario.portfolio().dirty_from is None
    after = scenario.vectors()
    index = after["date"].index("2025-01-08T00:00:00")
    assert after["profit_vector"][index] > before["profit_vector"][index]
    _assert_same(after, scenario.calculated())

    # Taking the manual price away marks the portfolio again.
    prices.delete_manual_price(scenario.pln_asset.id, date(2025, 1, 8))
    scenario.settle()
    assert scenario.vectors()["profit_vector"][index] == pytest.approx(
        before["profit_vector"][index]
    )


def test_a_manual_rate_marks_the_portfolios_of_the_pair(scenario: Scenario) -> None:
    scenario.settle()
    before = scenario.vectors()
    pln, usd = _currency(scenario.session, "PLN"), _currency(scenario.session, "USD")
    fx = assets_wiring.build_fx_rate_service(scenario.session)

    fx.set_manual_rate(usd.id, pln.id, date(2025, 1, 8), D("5"))
    scenario.settle()

    after = scenario.vectors()
    index = after["date"].index("2025-01-08T00:00:00")
    assert after["profit_vector"][index] > before["profit_vector"][index]
    _assert_same(after, scenario.calculated())


def test_existing_portfolio_rebuilt_after_version_bump(scenario: Scenario) -> None:
    scenario.settle()
    scenario.session.execute(
        text("UPDATE portfolios_portfolio SET series_version = 0 WHERE id = :id"),
        {"id": scenario.portfolio_id},
    )
    scenario.session.execute(
        text(
            "UPDATE portfolios_daily SET holdings_value = NULL, net_deposits = NULL,"
            " transaction_cost = NULL, dividend_income = NULL"
            " WHERE portfolio_id = :id"
        ),
        {"id": scenario.portfolio_id},
    )
    scenario.session.expunge_all()

    scenario.vectors()  # the calculator answers and schedules the rebuild

    portfolio = scenario.portfolio()
    assert portfolio.series_version == SERIES_VERSION
    _assert_same(scenario.vectors(), scenario.calculated())


def test_new_portfolio_has_current_series_version(
    integration_client: TestClient,
    integration_session: Session,
    integration_data: IntegrationData,
    auth_headers: dict[str, str],
) -> None:
    pln = _currency(integration_session, "PLN")

    created = integration_client.post(
        "/portfolios/",
        headers=auth_headers,
        json={"name": integration_data.value("new"), "base_currency_id": pln.id},
    )

    assert created.status_code == 201, created.text
    version = integration_session.scalar(
        select(Portfolio.series_version).where(Portfolio.id == created.json()["id"])
    )
    assert version == SERIES_VERSION


@pytest.fixture
def other_headers(
    integration_client: TestClient,
    integration_data: IntegrationData,
    monkeypatch: pytest.MonkeyPatch,
) -> dict[str, str]:
    email = f"{integration_data.value('other')}@example.com"
    registration = integration_client.post(
        "/auth/register", json={"email": email, "password": "StrongPass123"}
    )
    assert registration.status_code == 201, registration.text
    login = integration_client.post(
        "/auth/login", json={"email": email, "password": "StrongPass123"}
    )
    assert login.status_code == 200, login.text
    assert email not in get_settings().admin_emails
    return {"Authorization": f"Bearer {login.json()['access']}"}


def test_other_owner_portfolio_vectors_404(
    scenario: Scenario, other_headers: dict[str, str]
) -> None:
    scenario.settle()
    params = {
        "startDate": "2025-01-02",
        "endDate": utc_today().isoformat(),
        "vectors": '["pocket_value_vector"]',
    }

    foreign = scenario.client.get(
        "/portfolios/portfolio-vectors",
        headers=other_headers,
        params={**params, "portfolioName": scenario.name},
    )
    missing = scenario.client.get(
        "/portfolios/portfolio-vectors",
        headers=scenario.headers,
        params={**params, "portfolioName": "no such portfolio"},
    )

    for response in (foreign, missing):
        assert response.status_code == 404
        assert response.json()["code"] == "PORTFOLIO_NOT_FOUND"
    assert "pocket_value_vector" not in foreign.text


def test_other_owner_positions_404(
    scenario: Scenario, other_headers: dict[str, str]
) -> None:
    response = scenario.client.get(
        "/portfolios/positions",
        headers=other_headers,
        params={"portfolio_name": scenario.name},
    )

    assert response.status_code == 404
    assert response.json()["code"] == "PORTFOLIO_NOT_FOUND"


def test_an_empty_portfolio_has_no_vectors_but_is_not_a_404(
    scenario: Scenario,
    integration_data: IntegrationData,
) -> None:
    pln = _currency(scenario.session, "PLN")
    empty = integration_data.value("empty")
    scenario.post("/portfolios/", {"name": empty, "base_currency_id": pln.id})

    response = scenario.client.get(
        "/portfolios/portfolio-vectors",
        headers=scenario.headers,
        params={
            "portfolioName": empty,
            "startDate": "2025-01-02",
            "endDate": utc_today().isoformat(),
        },
    )

    assert response.status_code == 200
    assert response.json() == {}


ACCOUNT_KEYS = [
    "net_deposits_vector",
    "transaction_cost_vector",
    "dividend_income_vector",
    "free_cash_vector",
    "profit_vector",
    "portfolio_value_vector",
    "twr_index_vector",
    "drawdown_vector",
]


def _account_query(keys: list[str]) -> dict[str, str]:
    return {
        "startDate": "2025-01-02",
        "endDate": utc_today().isoformat(),
        "vectors": str(keys).replace("'", '"'),
    }


def test_account_vectors_stored_equal_calculator(scenario: Scenario) -> None:
    """The account in USD over a PLN portfolio: the sums from the stored rows,
    converted at the stored daily rate, equal the calculator's."""
    usd = _currency(scenario.session, "USD")
    scenario.session.execute(
        text("UPDATE users SET base_currency_id = :c WHERE id = :u"),
        {"c": usd.id, "u": scenario.owner_id},
    )
    scenario.provider.fx_history[("PLN", "USD")] = {
        day: D("0.25") if day <= date(2025, 1, 10) else D("0.24")
        for day in _closes("1", "1")
    }
    scenario.settle()

    def account() -> dict[str, Any]:
        response = scenario.client.get(
            "/portfolios/account-vectors",
            headers=scenario.headers,
            params=_account_query(ACCOUNT_KEYS),
        )
        assert response.status_code == 200, response.text
        body: dict[str, Any] = response.json()
        return body

    account()  # no stored PLN/USD rate yet: the calculator answers and stores it
    calls = list(scenario.provider.calls)
    stored = account()
    assert scenario.provider.calls == calls  # the rows and stored rates only

    service = portfolios_wiring.build_account_metrics_service(scenario.session)
    service._reader = None
    from app.modules.portfolios.schemas.metrics import AccountVectorsQuery

    expected = service.account_vectors(
        scenario.owner_id,
        AccountVectorsQuery.model_validate(_account_query(ACCOUNT_KEYS)),
        usd.id,
    ).response.model_dump(mode="json")

    assert stored["date"] == expected["date"]
    for key in ACCOUNT_KEYS:
        tolerance = {"abs": 1e-6, "rel": 1e-8}
        assert stored[key] == pytest.approx(expected[key], nan_ok=True, **tolerance)

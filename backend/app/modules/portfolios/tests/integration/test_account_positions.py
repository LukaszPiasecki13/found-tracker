"""`GET /portfolios/account-positions` over real HTTP and the test database: the
owner's portfolios merged per asset in the account currency.

Rates are the "USD per one unit" values `assets` keeps, recorded as manual rates in
the rate history inside the test transaction, which is rolled back afterwards."""

from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.conftest import IntegrationData
from app.modules.assets import entrypoints as assets_entrypoints
from app.modules.assets import wiring as assets_wiring
from app.modules.assets.models import Asset, AssetClass, Currency

D = Decimal


@pytest.fixture(autouse=True)
def _no_background_refresh(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(assets_entrypoints, "daily_refresh", lambda *args, **kw: None)


def _when(day: int) -> str:
    return datetime(2025, 1, day, 12, tzinfo=UTC).isoformat()


def _currency(
    session: Session, code: str, rate: str, *, quoted: bool = True
) -> Currency:
    currency = session.scalar(select(Currency).where(Currency.code == code))
    if currency is None:
        currency = Currency(code=code, exchange_rate=D(rate))
        session.add(currency)
    currency.exchange_rate = D(rate)
    session.flush()
    usd = session.scalar(select(Currency).where(Currency.code == "USD"))
    if quoted and usd is not None and usd.id != currency.id:
        assets_wiring.build_fx_rate_service(session).record_manual_rate_to_base(
            currency, D(rate)
        )
        session.flush()
    return currency


def _asset(
    session: Session,
    data: IntegrationData,
    suffix: str,
    currency: Currency,
    price: str,
) -> Asset:
    asset_class = session.scalar(select(AssetClass).order_by(AssetClass.id))
    assert asset_class is not None, "the integration database needs an asset class"
    asset = Asset(
        ticker=data.value(suffix)[:20].upper(),
        name=f"Asset {suffix}",
        asset_class_id=asset_class.id,
        currency_id=currency.id,
        current_price=D(price),
        exchange="",
        sector="",
    )
    session.add(asset)
    session.flush()
    return asset


class Api:
    def __init__(self, client: TestClient, headers: dict[str, str]) -> None:
        self.client = client
        self.headers = headers

    def create_portfolio(self, name: str, currency: Currency) -> int:
        response = self.client.post(
            "/portfolios/",
            headers=self.headers,
            json={"name": name, "base_currency_id": currency.id},
        )
        assert response.status_code == 201, response.text
        return int(response.json()["id"])

    def operation(self, portfolio_id: int, **payload: Any) -> None:
        response = self.client.post(
            "/portfolios/operations",
            headers=self.headers,
            json={"portfolio_id": portfolio_id, **payload},
        )
        assert response.status_code == 201, response.text

    def deposit(self, portfolio_id: int, amount: int) -> None:
        self.operation(
            portfolio_id,
            operation_type="deposit",
            amount=amount,
            operation_date=_when(2),
        )

    def buy(
        self, portfolio_id: int, asset: Asset, quantity: int, price: int, fx_rate: int
    ) -> None:
        self.operation(
            portfolio_id,
            operation_type="buy",
            asset_id=asset.id,
            quantity=quantity,
            price=price,
            fx_rate=fx_rate,
            operation_date=_when(3),
        )

    def account_positions(self) -> Any:
        return self.client.get("/portfolios/account-positions", headers=self.headers)

    def set_account_currency(self, currency: Currency) -> None:
        response = self.client.patch(
            "/auth/me", headers=self.headers, json={"base_currency_id": currency.id}
        )
        assert response.status_code == 200, response.text


def _register(client: TestClient, data: IntegrationData, name: str) -> dict[str, str]:
    email = f"{data.value(name)}@example.com"
    payload = {"email": email, "password": "StrongPass123"}
    assert client.post("/auth/register", json=payload).status_code == 201
    login = client.post("/auth/login", json=payload)
    return {"Authorization": f"Bearer {login.json()['access']}"}


def test_account_positions_merge_across_portfolios_in_db(
    integration_client: TestClient,
    integration_session: Session,
    integration_data: IntegrationData,
    auth_headers: dict[str, str],
) -> None:
    usd = _currency(integration_session, "USD", "1")
    pln = _currency(integration_session, "PLN", "0.25")
    shared = _asset(integration_session, integration_data, "shared", usd, "100")
    api = Api(integration_client, auth_headers)
    us_id = api.create_portfolio(integration_data.value("us"), usd)
    pl_id = api.create_portfolio(integration_data.value("pl"), pln)
    api.deposit(us_id, 5000)
    api.deposit(pl_id, 5000)
    api.buy(us_id, shared, quantity=10, price=80, fx_rate=1)
    api.buy(pl_id, shared, quantity=5, price=90, fx_rate=4)

    response = api.account_positions()

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["currency"] == "PLN"
    [row] = body["positions"]
    assert row["asset_id"] == shared.id
    assert row["quantity"] == 15
    # 10 x 100 USD and 5 x 100 USD, at 4 PLN per USD.
    assert row["market_value"] == 6000
    assert {h["portfolio_name"]: h["market_value"] for h in row["holdings"]} == {
        integration_data.value("us"): 4000,
        integration_data.value("pl"): 2000,
    }
    assert sum(h["quantity"] for h in row["holdings"]) == row["quantity"]
    assert body["positions_value"] == 6000
    assert body["total_value"] == body["cash_balance"] + body["positions_value"]

    api.set_account_currency(usd)
    in_usd = api.account_positions().json()
    assert in_usd["currency"] == "USD"
    assert in_usd["positions"][0]["market_value"] == 1500


def test_account_positions_are_isolated_by_owner(
    integration_client: TestClient,
    integration_session: Session,
    integration_data: IntegrationData,
    auth_headers: dict[str, str],
) -> None:
    pln = _currency(integration_session, "PLN", "0.25")
    shared = _asset(integration_session, integration_data, "iso", pln, "50")
    mine = Api(integration_client, auth_headers)
    other = Api(
        integration_client, _register(integration_client, integration_data, "o")
    )
    nobody = Api(
        integration_client, _register(integration_client, integration_data, "n")
    )
    for api, quantity, tag in ((mine, 2, "m"), (other, 7, "o")):
        portfolio_id = api.create_portfolio(integration_data.value(f"p{tag}"), pln)
        api.deposit(portfolio_id, 1000)
        api.buy(portfolio_id, shared, quantity=quantity, price=40, fx_rate=1)

    mine_body = mine.account_positions().json()
    other_body = other.account_positions().json()
    nobody_body = nobody.account_positions().json()

    assert [r["quantity"] for r in mine_body["positions"]] == [2]
    assert [r["quantity"] for r in other_body["positions"]] == [7]
    assert nobody_body["positions"] == []
    assert nobody_body["total_value"] == 0
    assert nobody_body["currency"] == "PLN"


def test_account_positions_rate_missing_fails_the_whole_view_in_db(
    integration_client: TestClient,
    integration_session: Session,
    integration_data: IntegrationData,
    auth_headers: dict[str, str],
) -> None:
    pln = _currency(integration_session, "PLN", "0.25")
    xts = _currency(integration_session, "XTS", "1", quoted=False)
    pln_asset = _asset(integration_session, integration_data, "pln", pln, "60")
    api = Api(integration_client, auth_headers)
    pln_id = api.create_portfolio(integration_data.value("ok"), pln)
    xts_id = api.create_portfolio(integration_data.value("xts"), xts)
    api.deposit(pln_id, 1000)
    api.buy(pln_id, pln_asset, quantity=5, price=50, fx_rate=1)
    api.deposit(xts_id, 100)

    failed = api.account_positions()

    assert failed.status_code == 404
    assert failed.json()["code"] == "RATE_MISSING"
    assert "positions" not in failed.json()

    _currency(integration_session, "XTS", "2")
    recovered = api.account_positions()
    assert recovered.status_code == 200, recovered.text
    assert recovered.json()["positions"][0]["market_value"] == 300


def test_account_positions_requires_authentication(
    integration_client: TestClient,
) -> None:
    response = integration_client.get("/portfolios/account-positions")

    assert response.status_code == 401

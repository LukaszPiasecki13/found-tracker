"""`GET /assets/bond-series/{series_code}` (provider prefill) and
`POST /assets/{asset_id}/bond-terms` (registration, always `source="manual"`,
administrator-only). The routers only delegate to `BondDataService`."""

from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.core.errors import (
    BondDataUnavailableError,
    BondTermsNotFoundError,
    register_error_handlers,
)
from app.core.market_data import BondTerms as BondTermsPort
from app.modules.assets.api import router
from app.modules.assets.dependencies import get_bond_data_service
from app.modules.assets.exceptions import AssetNotABondError
from app.modules.security.dependencies import get_current_user

USER = SimpleNamespace(id=1, email="admin@example.com", is_active=True)

EDO_PORT_TERMS = BondTermsPort(
    bond_symbol="EDO",
    series_code="EDO1036",
    nominal_value=Decimal("100.00"),
    issue_date=date(2026, 10, 1),
    maturity_date=date(2036, 10, 1),
    capitalization="annual",
    first_period_rate=Decimal("5.35"),
    reference_type="cpi",
    margin=Decimal("2.00"),
    redemption_fee=Decimal("3.00"),
)

EDO_REQUEST_PAYLOAD = {
    "bond_symbol": "EDO",
    "series_code": "EDO1036",
    "nominal_value": "100.00",
    "issue_date": "2026-10-01",
    "maturity_date": "2036-10-01",
    "capitalization": "annual",
    "first_period_rate": "5.35",
    "reference_type": "cpi",
    "margin": "2.00",
    "redemption_fee": "3.00",
}


@pytest.fixture(autouse=True)
def admins(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "admin_emails", [USER.email], raising=False)


def build_client(
    *, bond_data: MagicMock | None = None, user: SimpleNamespace = USER
) -> TestClient:
    app = FastAPI()
    register_error_handlers(app)
    app.include_router(router)
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_bond_data_service] = lambda: bond_data or MagicMock()
    return TestClient(app, raise_server_exceptions=False)


# --- GET /assets/bond-series/{series_code} ---


def test_search_bond_series_returns_prefill_data() -> None:
    bond_data = MagicMock()
    bond_data.lookup_series.return_value = EDO_PORT_TERMS

    response = build_client(bond_data=bond_data).get("/assets/bond-series/EDO1036")

    assert response.status_code == 200
    body = response.json()
    assert body["bond_symbol"] == "EDO"
    assert body["series_code"] == "EDO1036"
    assert body["first_period_rate"] == 5.35
    assert body["margin"] == 2.0
    bond_data.lookup_series.assert_called_once_with("EDO1036")


def test_search_bond_series_404_when_unknown() -> None:
    bond_data = MagicMock()
    bond_data.lookup_series.side_effect = BondTermsNotFoundError("nope")

    response = build_client(bond_data=bond_data).get("/assets/bond-series/ZZZ9999")

    assert response.status_code == 404
    assert response.json()["code"] == "BOND_TERMS_NOT_FOUND"


def test_search_bond_series_502_when_the_feed_is_down() -> None:
    bond_data = MagicMock()
    bond_data.lookup_series.side_effect = BondDataUnavailableError("down")

    response = build_client(bond_data=bond_data).get("/assets/bond-series/EDO1036")

    assert response.status_code == 502
    assert response.json()["code"] == "BOND_DATA_UNAVAILABLE"


# --- POST /assets/{asset_id}/bond-terms ---


def test_register_bond_terms_is_administrator_only() -> None:
    bond_data = MagicMock()
    regular = SimpleNamespace(id=2, email="user@example.com", is_active=True)

    response = build_client(bond_data=bond_data, user=regular).post(
        "/assets/1/bond-terms", json=EDO_REQUEST_PAYLOAD
    )

    assert response.status_code == 403
    assert response.json()["code"] == "ADMIN_REQUIRED"
    bond_data.register_manual.assert_not_called()


def test_register_bond_terms_hands_the_terms_to_the_service() -> None:
    bond_data = MagicMock()
    bond_data.register_manual.return_value = SimpleNamespace(
        asset_id=1,
        bond_symbol="EDO",
        series_code="EDO1036",
        nominal_value=Decimal("100.00"),
        issue_date=date(2026, 10, 1),
        maturity_date=date(2036, 10, 1),
        capitalization="annual",
        first_period_rate=Decimal("5.35"),
        reference_type="cpi",
        margin=Decimal("2.00"),
        redemption_fee=Decimal("3.00"),
        source="manual",
    )

    response = build_client(bond_data=bond_data).post(
        "/assets/1/bond-terms", json=EDO_REQUEST_PAYLOAD
    )

    assert response.status_code == 201
    assert response.json()["source"] == "manual"
    bond_data.register_manual.assert_called_once_with(1, EDO_PORT_TERMS)


def test_register_bond_terms_reports_a_non_bond_asset() -> None:
    bond_data = MagicMock()
    bond_data.register_manual.side_effect = AssetNotABondError

    response = build_client(bond_data=bond_data).post(
        "/assets/1/bond-terms", json=EDO_REQUEST_PAYLOAD
    )

    assert response.status_code == 400
    assert response.json()["code"] == "ASSET_NOT_A_BOND"


@pytest.mark.parametrize(
    "field,bad_value",
    [("bond_symbol", "NOPE"), ("capitalization", "weekly"), ("reference_type", "wat")],
)
def test_register_bond_terms_rejects_unknown_enum_values(
    field: str, bad_value: str
) -> None:
    payload = EDO_REQUEST_PAYLOAD | {field: bad_value}

    response = build_client().post("/assets/1/bond-terms", json=payload)

    assert response.status_code == 422


def test_register_bond_terms_rejects_extra_fields() -> None:
    payload = EDO_REQUEST_PAYLOAD | {"unexpected_field": "x"}

    response = build_client().post("/assets/1/bond-terms", json=payload)

    assert response.status_code == 422

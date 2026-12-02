from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.errors import BadRequestError, ConflictError, register_error_handlers
from app.core.rate_limit import register_rate_limiting
from app.modules.core_data.dependencies import get_user_service
from app.modules.security.api.users import router
from app.modules.security.constants import ACCOUNT_UPDATE_RATE_LIMIT
from app.modules.security.dependencies import get_current_user


def build_client(
    user_service: MagicMock,
    current_user: object | None = None,
) -> TestClient:
    app = FastAPI()
    register_error_handlers(app)
    app.include_router(router)
    app.dependency_overrides[get_user_service] = lambda: user_service
    if current_user is not None:
        app.dependency_overrides[get_current_user] = lambda: current_user
    return TestClient(app)


def test_register_endpoint_uses_email_password_payload() -> None:
    user_service = MagicMock()
    user_service.register.return_value = SimpleNamespace(
        id=1,
        email="user@example.com",
        is_active=True,
        base_currency_id=None,
    )
    client = build_client(user_service)

    response = client.post(
        "/auth/register",
        json={"email": "user@example.com", "password": "StrongPass123"},
    )

    assert response.status_code == 201
    assert response.json() == {
        "id": 1,
        "email": "user@example.com",
        "is_active": True,
        "base_currency_id": None,
    }
    user_service.register.assert_called_once()


def test_register_endpoint_never_exposes_password_hash() -> None:
    user_service = MagicMock()
    user_service.register.return_value = SimpleNamespace(
        id=1,
        email="user@example.com",
        is_active=True,
        base_currency_id=None,
        password_hash="secret-hash",
    )
    client = build_client(user_service)

    response = client.post(
        "/auth/register",
        json={"email": "user@example.com", "password": "StrongPass123"},
    )

    assert "password_hash" not in response.json()


def test_register_endpoint_rejects_unknown_fields() -> None:
    client = build_client(MagicMock())

    response = client.post(
        "/auth/register",
        json={
            "email": "user@example.com",
            "password": "StrongPass123",
            "is_active": False,
        },
    )

    assert response.status_code == 422


def test_register_endpoint_maps_conflict_to_409_with_code() -> None:
    user_service = MagicMock()
    user_service.register.side_effect = ConflictError(
        "Email already registered", code="EMAIL_ALREADY_REGISTERED"
    )
    client = build_client(user_service)

    response = client.post(
        "/auth/register",
        json={"email": "user@example.com", "password": "StrongPass123"},
    )

    assert response.status_code == 409
    assert response.json() == {
        "detail": "Email already registered",
        "code": "EMAIL_ALREADY_REGISTERED",
    }


def test_me_endpoint_returns_current_user() -> None:
    current_user = SimpleNamespace(
        id=1, email="user@example.com", is_active=True, base_currency_id=4
    )
    client = build_client(MagicMock(), current_user=current_user)

    response = client.get("/auth/me")

    assert response.status_code == 200
    assert response.json()["email"] == "user@example.com"
    assert response.json()["base_currency_id"] == 4


def test_register_endpoint_is_closed_when_registration_disabled(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "registration_enabled", False)
    user_service = MagicMock()
    client = build_client(user_service)

    response = client.post(
        "/auth/register",
        json={"email": "user@example.com", "password": "StrongPass123"},
    )

    assert response.status_code == 403
    assert response.json()["code"] == "REGISTRATION_DISABLED"
    user_service.register.assert_not_called()


def _me(base_currency_id: int | None = None) -> SimpleNamespace:
    return SimpleNamespace(
        id=1,
        email="user@example.com",
        is_active=True,
        base_currency_id=base_currency_id,
    )


def test_register_response_includes_base_currency_id() -> None:
    user_service = MagicMock()
    user_service.register.return_value = _me()
    client = build_client(user_service)

    response = client.post(
        "/auth/register",
        json={"email": "user@example.com", "password": "StrongPass123"},
    )

    assert response.json()["base_currency_id"] is None
    assert "password_hash" not in response.json()


def test_patch_me_updates_the_currency() -> None:
    user_service = MagicMock()
    user_service.update_base_currency.return_value = _me(2)
    client = build_client(user_service, current_user=_me())

    response = client.patch("/auth/me", json={"base_currency_id": 2})

    assert response.status_code == 200
    assert response.json()["base_currency_id"] == 2
    user_service.update_base_currency.assert_called_once_with(1, 2)


def test_patch_me_accepts_the_largest_id_the_column_holds() -> None:
    user_service = MagicMock()
    user_service.update_base_currency.return_value = _me(2**63 - 1)
    client = build_client(user_service, current_user=_me())

    response = client.patch("/auth/me", json={"base_currency_id": 2**63 - 1})

    assert response.status_code == 200


@pytest.mark.parametrize(
    "payload",
    [
        {"base_currency_id": 0},
        {"base_currency_id": -1},
        {"base_currency_id": 2**63},
        {"base_currency_id": None},
        {"base_currency_id": True},
        {"base_currency_id": "2"},
        {"base_currency_id": 2.0},
        {},
    ],
)
def test_patch_me_rejects_bad_payloads(payload: dict[str, object]) -> None:
    user_service = MagicMock()
    client = build_client(user_service, current_user=_me())

    response = client.patch("/auth/me", json=payload)

    assert response.status_code == 422
    user_service.update_base_currency.assert_not_called()


@pytest.mark.parametrize(
    "extra",
    [
        {"email": "x@example.com"},
        {"is_active": False},
        {"id": 9},
        {"password_hash": "h"},
    ],
)
def test_patch_me_cannot_change_other_fields(extra: dict[str, object]) -> None:
    user_service = MagicMock()
    client = build_client(user_service, current_user=_me())

    response = client.patch("/auth/me", json={"base_currency_id": 2, **extra})

    assert response.status_code == 422
    user_service.update_base_currency.assert_not_called()


def test_patch_me_requires_authentication() -> None:
    app = FastAPI()
    register_error_handlers(app)
    app.include_router(router)
    client = TestClient(app)

    response = client.patch("/auth/me", json={"base_currency_id": 2})

    assert response.status_code == 401
    assert "code" in response.json()


def test_patch_me_unknown_currency_is_400_with_code() -> None:
    user_service = MagicMock()
    user_service.update_base_currency.side_effect = BadRequestError(
        "Currency does not exist", code="CURRENCY_NOT_FOUND"
    )
    client = build_client(user_service, current_user=_me())

    response = client.patch("/auth/me", json={"base_currency_id": 999})

    assert response.status_code == 400
    assert response.json() == {
        "detail": "Currency does not exist",
        "code": "CURRENCY_NOT_FOUND",
    }


def test_patch_me_is_rate_limited() -> None:
    app = FastAPI()
    register_error_handlers(app)
    register_rate_limiting(app)
    app.include_router(router)
    user_service = MagicMock()
    user_service.update_base_currency.return_value = _me(2)
    app.dependency_overrides[get_user_service] = lambda: user_service
    app.dependency_overrides[get_current_user] = lambda: _me()
    client = TestClient(app)
    allowed = int(ACCOUNT_UPDATE_RATE_LIMIT.split("/")[0])

    for _ in range(allowed):
        assert client.patch("/auth/me", json={"base_currency_id": 2}).status_code == 200

    response = client.patch("/auth/me", json={"base_currency_id": 2})

    assert response.status_code == 429
    assert response.json()["code"] == "RATE_LIMIT_EXCEEDED"

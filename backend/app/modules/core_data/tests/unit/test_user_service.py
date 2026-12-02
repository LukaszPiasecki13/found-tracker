from functools import partial
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from sqlalchemy.exc import IntegrityError

from app.core.errors import BadRequestError, ConflictError, NotFoundError
from app.infrastructure.sql.repository import SQLRepository
from app.modules.core_data.schemas.users import UserCreateRequest, UserUpdateRequest
from app.modules.core_data.services.users import UserService


@pytest.fixture
def session() -> MagicMock:
    return MagicMock()


@pytest.fixture
def repo(session: MagicMock) -> MagicMock:
    repo = MagicMock()
    repo.commit = session.commit
    repo.rollback = session.rollback
    repo.transaction = partial(SQLRepository.transaction, repo)
    return repo


@pytest.fixture
def service(repo: MagicMock) -> UserService:
    return UserService(repo)


def test_register_normalizes_email_and_hashes_password(
    service: UserService,
    repo: MagicMock,
    session: MagicMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo.find_by_email.return_value = None
    repo.create.side_effect = lambda email, password_hash: SimpleNamespace(
        email=email, password_hash=password_hash
    )
    monkeypatch.setattr(
        "app.modules.core_data.services.users.hash_password",
        lambda password: f"hashed:{password}",
    )

    user = service.register(
        UserCreateRequest(email="User@Example.com", password="StrongPass123")
    )

    assert user.email == "user@example.com"
    assert user.password_hash == "hashed:StrongPass123"
    repo.find_by_email.assert_called_once_with("user@example.com")
    session.commit.assert_called_once()


def test_register_rejects_duplicate_email(
    service: UserService,
    repo: MagicMock,
    session: MagicMock,
) -> None:
    repo.find_by_email.return_value = SimpleNamespace(id=1)

    with pytest.raises(ConflictError) as exc_info:
        service.register(
            UserCreateRequest(email="user@example.com", password="StrongPass123")
        )

    assert exc_info.value.status_code == 409
    assert exc_info.value.code == "EMAIL_ALREADY_REGISTERED"
    repo.create.assert_not_called()
    session.commit.assert_not_called()
    session.rollback.assert_called_once()


def test_find_by_email_normalizes_the_lookup_key(
    service: UserService, repo: MagicMock
) -> None:
    found = SimpleNamespace(id=1)
    repo.find_by_email.return_value = found

    assert service.find_by_email("  User@Example.com ") is found
    repo.find_by_email.assert_called_once_with("user@example.com")


def test_find_by_id_returns_none_when_missing(
    service: UserService, repo: MagicMock
) -> None:
    repo.find_by_id.return_value = None

    assert service.find_by_id(7) is None
    repo.find_by_id.assert_called_once_with(7)


def test_request_schema_forbids_unknown_fields() -> None:
    with pytest.raises(ValueError):
        UserCreateRequest.model_validate(
            {"email": "user@example.com", "password": "StrongPass123", "role": "x"}
        )


def test_register_translates_a_lost_race_on_the_unique_email(
    service: UserService,
    repo: MagicMock,
    session: MagicMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Regression: two sign-ups with one e-mail both pass the lookup; the loser's
    commit hits the unique index and used to surface as a 500."""
    from sqlalchemy.exc import IntegrityError

    monkeypatch.setattr(
        "app.modules.core_data.services.users.hash_password", lambda password: "h"
    )
    repo.find_by_email.return_value = None
    session.commit.side_effect = IntegrityError("INSERT", {}, Exception("unique"))

    with pytest.raises(ConflictError) as raised:
        service.register(
            UserCreateRequest(email="race@example.com", password="StrongPass123")
        )

    assert raised.value.code == "EMAIL_ALREADY_REGISTERED"
    session.rollback.assert_called_once()


def test_update_base_currency_sets_the_currency(
    service: UserService, repo: MagicMock, session: MagicMock
) -> None:
    user = SimpleNamespace(id=7, base_currency_id=None)
    repo.get_by_id.return_value = user
    repo.set_base_currency.return_value = user

    assert service.update_base_currency(7, 3) is user

    repo.get_by_id.assert_called_once_with(7)
    repo.set_base_currency.assert_called_once_with(user, 3)
    session.commit.assert_called_once()


def test_update_base_currency_accepts_the_same_currency_again(
    service: UserService, repo: MagicMock, session: MagicMock
) -> None:
    user = SimpleNamespace(id=7, base_currency_id=3)
    repo.get_by_id.return_value = user
    repo.set_base_currency.return_value = user

    assert service.update_base_currency(7, 3) is user
    session.commit.assert_called_once()


def test_update_base_currency_unknown_currency_is_currency_not_found(
    service: UserService, repo: MagicMock, session: MagicMock
) -> None:
    repo.get_by_id.return_value = SimpleNamespace(id=7)
    repo.set_base_currency.side_effect = IntegrityError(
        "UPDATE", {}, Exception("foreign key")
    )

    with pytest.raises(BadRequestError) as raised:
        service.update_base_currency(7, 999)

    assert raised.value.status_code == 400
    assert raised.value.code == "CURRENCY_NOT_FOUND"
    session.commit.assert_not_called()
    session.rollback.assert_called_once()


def test_update_base_currency_missing_user_is_user_not_found(
    service: UserService, repo: MagicMock, session: MagicMock
) -> None:
    repo.get_by_id.side_effect = NotFoundError("User not found", code="USER_NOT_FOUND")

    with pytest.raises(NotFoundError) as raised:
        service.update_base_currency(7, 3)

    assert raised.value.code == "USER_NOT_FOUND"
    repo.set_base_currency.assert_not_called()
    session.commit.assert_not_called()


def test_update_request_schema_forbids_unknown_fields() -> None:
    with pytest.raises(ValueError):
        UserUpdateRequest.model_validate({"base_currency_id": 2, "email": "x@y.pl"})

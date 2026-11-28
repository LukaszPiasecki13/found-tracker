"""Unit tests for `SQLRepository`. Tests use a mocked session."""

from unittest.mock import MagicMock

import pytest

from app.infrastructure.sql.repository import SQLRepository


def test_transaction_commits_on_success() -> None:
    session = MagicMock()

    with SQLRepository(session).transaction():
        pass

    session.commit.assert_called_once()
    session.rollback.assert_not_called()


def test_transaction_rolls_back_and_reraises_on_error() -> None:
    session = MagicMock()

    with pytest.raises(ValueError, match="boom"), SQLRepository(session).transaction():
        raise ValueError("boom")

    session.rollback.assert_called_once()
    session.commit.assert_not_called()


def test_a_failing_commit_is_rolled_back_and_reraised() -> None:
    """Regression: the commit ran outside the `try`, so a commit that failed
    (unique index, serialization failure) left the session un-rolled-back and
    the service's follow-up lookup raised `PendingRollbackError` (HTTP 500)."""
    session = MagicMock()
    session.commit.side_effect = RuntimeError("commit failed")

    with (
        pytest.raises(RuntimeError, match="commit failed"),
        SQLRepository(session).transaction(),
    ):
        pass

    session.rollback.assert_called_once()


def test_recover_on_db_error_rolls_back_and_reraises_a_database_error() -> None:
    from sqlalchemy.exc import OperationalError

    session = MagicMock()

    with (
        pytest.raises(OperationalError),
        SQLRepository(session).recover_on_db_error(),
    ):
        raise OperationalError("SELECT", {}, Exception("statement timeout"))

    session.rollback.assert_called_once()
    session.commit.assert_not_called()


def test_recover_on_db_error_leaves_other_errors_and_success_alone() -> None:
    session = MagicMock()

    with SQLRepository(session).recover_on_db_error():
        pass
    with pytest.raises(ValueError), SQLRepository(session).recover_on_db_error():
        raise ValueError("not a database error")

    session.rollback.assert_not_called()
    session.commit.assert_not_called()


def test_transaction_does_not_swallow_base_exceptions_into_a_commit() -> None:
    session = MagicMock()

    with pytest.raises(KeyboardInterrupt), SQLRepository(session).transaction():
        raise KeyboardInterrupt

    session.commit.assert_not_called()


def test_savepoint_enters_and_exits_the_nested_transaction() -> None:
    session = MagicMock()

    with SQLRepository(session).savepoint():
        pass

    nested = session.begin_nested.return_value
    nested.__enter__.assert_called_once()
    nested.__exit__.assert_called_once()


def test_an_exception_still_exits_the_nested_transaction() -> None:
    session = MagicMock()

    with pytest.raises(ValueError), SQLRepository(session).savepoint():
        raise ValueError("boom")

    session.begin_nested.return_value.__exit__.assert_called_once()


def test_flush_and_refresh_delegate_to_the_session() -> None:
    session = MagicMock()
    repo = SQLRepository(session)
    entity = object()

    repo.flush()
    repo.refresh(entity)

    session.flush.assert_called_once()
    session.refresh.assert_called_once_with(entity)


def test_save_new_adds_flushes_and_reloads_the_entity() -> None:
    from unittest.mock import MagicMock

    session = MagicMock()
    repo = SQLRepository(session)
    entity = object()

    assert repo.save_new(entity) is entity

    session.add.assert_called_once_with(entity)
    session.flush.assert_called_once_with()
    session.refresh.assert_called_once_with(entity)

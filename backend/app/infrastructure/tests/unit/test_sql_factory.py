"""
Unit tests for SQLConnectionFactory.

Tests use mocks - no real database connection is required.
"""

import logging
from contextlib import suppress
from unittest.mock import MagicMock, patch

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, scoped_session, sessionmaker

from app.infrastructure.sql.factory import (
    SQLConnectionFactory,
    _mask_url,
    install_idle_ping,
)

SQLITE_URL = "sqlite:///test.db"
POSTGRES_URL = "postgresql+psycopg2://user:pass@localhost:5432/testdb"
POSTGRES_URL_2 = "postgresql+psycopg2://user:pass@localhost:5432/otherdb"


class TestSQLConnectionFactory:
    """Unit tests for SQL connection factory."""

    @patch("app.infrastructure.sql.factory.create_engine")
    def test_init_creates_engine_once(self, mock_create_engine):
        """get_or_create_engine creates exactly one engine for the provided URL."""
        mock_create_engine.return_value = MagicMock()

        factory = SQLConnectionFactory()
        factory.get_or_create_engine(SQLITE_URL)

        mock_create_engine.assert_called_once()
        assert factory._engines[SQLITE_URL] is mock_create_engine.return_value

    @patch("app.infrastructure.sql.factory.create_engine")
    def test_sqlite_url_sets_check_same_thread(self, mock_create_engine):
        """SQLite URLs get check_same_thread=False in connect_args."""
        mock_create_engine.return_value = MagicMock()

        factory = SQLConnectionFactory()
        factory.get_or_create_engine(SQLITE_URL)

        call_kwargs = mock_create_engine.call_args[1]
        assert call_kwargs["connect_args"] == {"check_same_thread": False}

    @patch("app.infrastructure.sql.factory.create_engine")
    def test_non_sqlite_url_has_no_connect_args(self, mock_create_engine):
        """Non-SQLite URLs do not receive check_same_thread."""
        mock_create_engine.return_value = MagicMock()

        factory = SQLConnectionFactory()
        factory.get_or_create_engine(POSTGRES_URL)

        call_kwargs = mock_create_engine.call_args[1]
        assert call_kwargs["connect_args"] == {}

    @patch("app.infrastructure.sql.factory.create_engine")
    def test_pool_pre_ping_is_not_used(self, mock_create_engine):
        """A ping on every checkout is a round trip to the remote database; the
        engine pings after idleness instead (`install_idle_ping`)."""
        mock_create_engine.return_value = MagicMock()

        factory = SQLConnectionFactory()
        factory.get_or_create_engine(POSTGRES_URL)

        assert not mock_create_engine.call_args[1].get("pool_pre_ping")

    def test_create_session_factory_returns_scoped_session_by_default(self):
        """Default session factory should be scoped and bind sessions to the engine."""
        factory = SQLConnectionFactory()
        engine = create_engine("sqlite+pysqlite:///:memory:")

        session_factory = factory.create_session_factory(engine)

        assert isinstance(session_factory, scoped_session)
        session = session_factory()
        assert isinstance(session, Session)
        session.close()
        session_factory.remove()

    def test_create_session_factory_can_return_plain_sessionmaker(self):
        """The factory can also return a plain sessionmaker when requested."""
        factory = SQLConnectionFactory()
        engine = create_engine("sqlite+pysqlite:///:memory:")

        session_factory = factory.create_session_factory(
            engine,
            autoflush=True,
            use_scoped_session=False,
        )

        assert isinstance(session_factory, sessionmaker)
        assert session_factory.kw["autoflush"] is True
        session = session_factory()
        assert isinstance(session, Session)
        session.close()

    @patch("app.infrastructure.sql.factory.create_engine")
    def test_same_url_returns_cached_engine(self, mock_create_engine):
        """Same URL should hit the cache and avoid a second engine."""
        mock_create_engine.return_value = MagicMock()

        factory = SQLConnectionFactory()
        first_engine = factory.get_or_create_engine(SQLITE_URL)
        engine_again = factory.get_or_create_engine(SQLITE_URL)

        assert first_engine is engine_again
        mock_create_engine.assert_called_once()

    @patch("app.infrastructure.sql.factory.create_engine")
    def test_different_urls_create_separate_engines(self, mock_create_engine):
        """Different URLs produce separate, independently cached engines."""
        engine_a, engine_b = MagicMock(), MagicMock()
        mock_create_engine.side_effect = [engine_a, engine_b]

        factory = SQLConnectionFactory()
        first_engine = factory.get_or_create_engine(POSTGRES_URL)
        second_engine = factory.get_or_create_engine(POSTGRES_URL_2)

        assert first_engine is engine_a
        assert second_engine is engine_b
        assert mock_create_engine.call_count == 2

    @patch("app.infrastructure.sql.factory.create_engine")
    def test_engines_dict_tracks_all_created_engines(self, mock_create_engine):
        """_engines cache contains an entry for every unique URL used."""
        engine_a, engine_b = MagicMock(), MagicMock()
        mock_create_engine.side_effect = [engine_a, engine_b]

        factory = SQLConnectionFactory()
        factory.get_or_create_engine(POSTGRES_URL)
        factory.get_or_create_engine(POSTGRES_URL_2)

        assert POSTGRES_URL in factory._engines
        assert POSTGRES_URL_2 in factory._engines
        assert len(factory._engines) == 2

    @patch("app.infrastructure.sql.factory.create_engine")
    def test_dispose_all_disposes_every_engine(self, mock_create_engine):
        """dispose_all calls dispose() on every cached engine."""
        engine_a, engine_b = MagicMock(), MagicMock()
        mock_create_engine.side_effect = [engine_a, engine_b]

        factory = SQLConnectionFactory()
        factory.get_or_create_engine(POSTGRES_URL)
        factory.get_or_create_engine(POSTGRES_URL_2)

        factory.dispose_all()

        engine_a.dispose.assert_called_once()
        engine_b.dispose.assert_called_once()

    @patch("app.infrastructure.sql.factory.create_engine")
    def test_dispose_all_clears_cache(self, mock_create_engine):
        """dispose_all empties the _engines dict."""
        mock_create_engine.return_value = MagicMock()

        factory = SQLConnectionFactory()
        factory.get_or_create_engine(POSTGRES_URL)
        factory.dispose_all()

        assert factory._engines == {}

    @patch("app.infrastructure.sql.factory.create_engine")
    def test_dispose_all_continues_on_error(self, mock_create_engine):
        """dispose_all does not raise if one engine's dispose() fails."""
        broken_engine = MagicMock()
        broken_engine.dispose.side_effect = RuntimeError("connection lost")
        mock_create_engine.return_value = broken_engine

        factory = SQLConnectionFactory()
        factory.get_or_create_engine(POSTGRES_URL)

        # Must not raise
        factory.dispose_all()

        assert factory._engines == {}


class TestGetSessionDependency:
    """Tests for the session dependency generator."""

    @patch("app.infrastructure.sql.factory.create_engine")
    def test_get_session_dependency_yields_session(self, mock_create_engine):
        """get_session_dependency yields a session object."""
        mock_create_engine.return_value = MagicMock()
        factory = SQLConnectionFactory()

        mock_session = MagicMock()
        session_factory = MagicMock(return_value=mock_session)

        gen = factory.get_session_dependency(session_factory)()
        session = next(gen)

        assert session is mock_session

    @patch("app.infrastructure.sql.factory.create_engine")
    def test_get_session_dependency_closes_on_exit(self, mock_create_engine):
        """get_session_dependency closes the session in the finally block."""
        mock_create_engine.return_value = MagicMock()
        factory = SQLConnectionFactory()

        mock_session = MagicMock()
        session_factory = MagicMock(return_value=mock_session)

        gen = factory.get_session_dependency(session_factory)()
        next(gen)
        with suppress(StopIteration):
            next(gen)

        mock_session.close.assert_called_once()

    @patch("app.infrastructure.sql.factory.create_engine")
    def test_get_session_dependency_closes_on_exception(self, mock_create_engine):
        """get_session_dependency closes the session even if the consumer raises."""
        mock_create_engine.return_value = MagicMock()
        factory = SQLConnectionFactory()

        mock_session = MagicMock()
        session_factory = MagicMock(return_value=mock_session)

        gen = factory.get_session_dependency(session_factory)()
        next(gen)
        with suppress(ValueError):
            gen.throw(ValueError("consumer error"))

        mock_session.close.assert_called_once()

    def test_get_session_dependency_works_with_real_session_factory(self):
        """The dependency should work with a real SQLAlchemy session factory."""
        factory = SQLConnectionFactory()
        engine = MagicMock()
        session_factory = factory.create_session_factory(engine)

        dependency = factory.get_session_dependency(session_factory)
        gen = dependency()
        session = next(gen)

        assert isinstance(session, Session)
        with suppress(StopIteration):
            next(gen)


def _session() -> MagicMock:
    session = MagicMock(spec=Session)
    session.new, session.dirty, session.deleted = set(), set(), set()
    return session


def _scope(session: MagicMock):  # type: ignore[no-untyped-def]
    return SQLConnectionFactory().create_session_scope(lambda: session)


class TestCreateSessionScope:
    """Unit tests for `session_scope()` and the request dependency (ADR-0002)."""

    def test_scope_closes_and_never_commits_on_success(self) -> None:
        session = _session()

        with _scope(session)() as yielded:
            assert yielded is session

        session.close.assert_called_once()
        session.commit.assert_not_called()
        session.rollback.assert_not_called()

    @pytest.mark.parametrize("error", [ValueError("boom"), SystemExit(1)])
    def test_scope_rolls_back_and_closes_on_any_exception(
        self, error: BaseException
    ) -> None:
        session = _session()

        with pytest.raises(type(error)), _scope(session)():
            raise error

        session.rollback.assert_called_once()
        session.close.assert_called_once()
        session.commit.assert_not_called()

    def test_scope_keeps_the_original_error_when_rollback_fails(self) -> None:
        session = _session()
        session.rollback.side_effect = RuntimeError("rollback failed")

        with pytest.raises(ValueError, match="original"), _scope(session)():
            raise ValueError("original")

        session.close.assert_called_once()

    def test_scope_warns_about_uncommitted_changes(
        self,
        caplog: pytest.LogCaptureFixture,
    ) -> None:
        session = _session()
        session.new = {object()}

        with caplog.at_level(logging.WARNING), _scope(session)():
            pass

        assert "missing transaction()" in caplog.text
        session.commit.assert_not_called()

    def test_request_dependency_uses_the_same_mechanism(self) -> None:
        session = _session()
        dependency = SQLConnectionFactory().get_session_dependency(lambda: session)

        generator = dependency()
        assert next(generator) is session
        with pytest.raises(ValueError, match="boom"):
            generator.throw(ValueError("boom"))

        session.rollback.assert_called_once()
        session.close.assert_called_once()


class TestMaskUrl:
    """Tests for the URL masking helper."""

    def test_masks_password_in_postgres_url(self):
        url = "postgresql+psycopg2://admin:secret123@db.host:5432/mydb"
        result = _mask_url(url)
        assert "secret123" not in result
        assert "admin" in result
        assert "***" in result

    def test_masks_a_password_containing_an_at_sign(self):
        result = _mask_url("postgresql://admin:p@ss@db.host/mydb")
        assert "p@ss" not in result
        assert "db.host" in result

    def test_unparseable_url_is_not_echoed(self):
        assert "secret" not in _mask_url("not a url with secret")

    def test_passes_through_sqlite_url(self):
        url = "sqlite:///local.db"
        result = _mask_url(url)
        assert result == url

    def test_passes_through_url_without_credentials(self):
        url = "postgresql://localhost/mydb"
        result = _mask_url(url)
        assert result == url


class TestSchemaIsolation:
    @patch("app.infrastructure.sql.factory.event")
    @patch("app.infrastructure.sql.factory.create_engine")
    def test_postgres_schema_is_applied_per_transaction(
        self, mock_create_engine, mock_event
    ):
        """`SET LOCAL` on every `begin`, with the schema name quoted."""
        engine = MagicMock()
        engine.dialect.name = "postgresql"
        engine.dialect.identifier_preparer.quote.return_value = '"my schema"'
        mock_create_engine.return_value = engine

        SQLConnectionFactory().get_or_create_engine(POSTGRES_URL, "my schema")

        name, listener = mock_event.listen.call_args[0][1:3]
        assert name == "begin"
        connection = MagicMock()
        listener(connection)
        connection.exec_driver_sql.assert_called_once_with(
            'SET LOCAL search_path TO "my schema"'
        )

    @patch("app.infrastructure.sql.factory.event")
    @patch("app.infrastructure.sql.factory.create_engine")
    def test_no_begin_listener_without_schema(self, mock_create_engine, mock_event):
        engine = MagicMock()
        engine.dialect.name = "postgresql"
        mock_create_engine.return_value = engine

        SQLConnectionFactory().get_or_create_engine(POSTGRES_URL)

        mock_event.listen.assert_not_called()


class TestIdlePing:
    """A connection is pinged on checkout only after it sat in the pool for a
    while: after the host slept or the pooler restarted every pooled connection is
    dead and idle, while one used a moment ago needs no extra round trip."""

    @pytest.fixture
    def now(self) -> list[float]:
        return [1000.0]

    @pytest.fixture
    def engine(self, tmp_path, now):
        engine = create_engine(
            f"sqlite:///{tmp_path / 'idle.db'}",
            connect_args={"check_same_thread": False},
        )
        install_idle_ping(engine, idle_seconds=10.0, clock=lambda: now[0])
        yield engine
        engine.dispose()

    @staticmethod
    def _use(engine) -> None:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))

    @staticmethod
    def _close_pooled_connection(engine) -> None:
        raw = engine.raw_connection()
        driver = raw.driver_connection
        raw.close()  # back in the pool, which has no idea ...
        driver.close()  # ... that the server went away

    def test_a_hot_connection_is_not_pinged(self, engine, now) -> None:
        self._use(engine)
        now[0] += 3

        with patch.object(
            engine.dialect, "do_ping", wraps=engine.dialect.do_ping
        ) as ping:
            self._use(engine)
            self._use(engine)

        ping.assert_not_called()

    def test_a_new_connection_is_not_pinged(self, engine) -> None:
        with patch.object(engine.dialect, "do_ping") as ping:
            self._use(engine)

        ping.assert_not_called()

    def test_checkout_after_idle_replaces_a_dead_connection(self, engine, now) -> None:
        self._use(engine)
        self._close_pooled_connection(engine)
        now[0] += 60

        self._use(engine)  # no exception: the dead connection was replaced

    def test_two_dead_connections_in_a_row_are_replaced(self, engine, now) -> None:
        first = engine.raw_connection()
        second = engine.raw_connection()
        drivers = [first.driver_connection, second.driver_connection]
        first.close()
        second.close()
        for driver in drivers:
            driver.close()
        now[0] += 60

        self._use(engine)

    def test_a_dead_connection_used_while_hot_fails_as_it_would_without_ping(
        self, engine, now
    ) -> None:
        self._use(engine)
        self._close_pooled_connection(engine)
        now[0] += 1

        with pytest.raises(Exception, match="closed"):
            self._use(engine)

    def test_an_error_that_is_not_a_disconnect_is_not_swallowed(
        self, engine, now
    ) -> None:
        self._use(engine)
        now[0] += 60
        failure = engine.dialect.loaded_dbapi.OperationalError("disk I/O error")

        with (
            patch.object(engine.dialect, "do_ping", side_effect=failure),
            pytest.raises(OperationalError, match="disk I/O"),
        ):
            self._use(engine)

    def test_a_mock_engine_gets_no_pool_listener(self) -> None:
        with patch("app.infrastructure.sql.factory.event") as event:
            install_idle_ping(MagicMock())

        event.listen.assert_not_called()

    def test_the_factory_installs_the_ping_on_a_real_engine(self, tmp_path) -> None:
        from sqlalchemy import event as sa_event

        engine = SQLConnectionFactory().get_or_create_engine(
            f"sqlite:///{tmp_path / 'wired.db'}"
        )
        try:
            assert sa_event.contains(engine.pool, "checkin", _listener_of(engine))
        finally:
            engine.dispose()


def _listener_of(engine):
    """The function the pool's `checkin` event runs, whatever its name."""
    [listener] = engine.pool.dispatch.checkin
    return listener

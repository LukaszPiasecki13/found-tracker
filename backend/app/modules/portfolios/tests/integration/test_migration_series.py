"""The migration that adds the chart series (ADR-0025) on a database that already
holds portfolios: they get `series_version` 0 - to be rebuilt in the background - and
their stored rows keep their data with `NULL` series. Runs alembic in a subprocess
against a throw-away database created next to the test one; skipped when that is
not possible (a shared database, no right to create databases)."""

import os
import subprocess
import sys
import uuid
from collections.abc import Generator
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL, make_url
from sqlalchemy.exc import SQLAlchemyError

PREVIOUS_HEAD = "06483d32e0cb"
BACKEND = Path(__file__).resolve().parents[5]
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


def _alembic(url: URL, *args: str) -> subprocess.CompletedProcess[str]:
    env = {
        **os.environ,
        "DATABASE_URL": url.render_as_string(hide_password=False),
        "TEST_DATABASE_URL": url.render_as_string(hide_password=False),
        "DATABASE_SCHEMA": "public",
    }
    env.pop("TEST_SCHEMA", None)
    return subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=BACKEND,
        env=env,
        capture_output=True,
        text=True,
        check=False,
        timeout=300,
    )


@pytest.fixture
def throwaway_database() -> Generator[URL]:
    configured = os.environ.get("TEST_DATABASE_URL") or os.environ.get("DATABASE_URL")
    if not configured:
        pytest.skip("no test database configured")
    base = make_url(configured)
    if base.host not in _LOCAL_HOSTS:
        pytest.skip("migrations are only run against a local database")
    name = f"ft_migration_{uuid.uuid4().hex[:10]}"
    admin = create_engine(base, isolation_level="AUTOCOMMIT")
    try:
        with admin.connect() as connection:
            connection.execute(text(f'CREATE DATABASE "{name}"'))
    except SQLAlchemyError:
        admin.dispose()
        pytest.skip("cannot create a database here")
    try:
        yield base.set(database=name)
    finally:
        with admin.connect() as connection:
            connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()


def test_migration_sets_series_version_zero_for_existing_portfolio(
    throwaway_database: URL,
) -> None:
    before = _alembic(throwaway_database, "upgrade", PREVIOUS_HEAD)
    assert before.returncode == 0, before.stderr
    engine = create_engine(throwaway_database)
    with engine.begin() as connection:
        currency = connection.execute(
            text(
                "INSERT INTO assets_currency (code, exchange_rate)"
                " VALUES ('PLN', 1) RETURNING id"
            )
        ).scalar_one()
        user = connection.execute(
            text(
                "INSERT INTO users (email, password_hash, is_active)"
                " VALUES ('m@example.com', 'x', true) RETURNING id"
            )
        ).scalar_one()
        portfolio = connection.execute(
            text(
                "INSERT INTO portfolios_portfolio (owner_id, name, base_currency_id,"
                " cash_balance, total_deposited, is_active)"
                " VALUES (:u, 'Main', :c, 0, 0, true) RETURNING id"
            ),
            {"u": user, "c": currency},
        ).scalar_one()
        connection.execute(
            text(
                "INSERT INTO portfolios_daily (portfolio_id, day, value, cash, inflow,"
                " outflow, r_day, twr_index)"
                " VALUES (:p, '2025-01-02', 1000, 1000, 1000, 0, 0, 1)"
            ),
            {"p": portfolio},
        )

    upgraded = _alembic(throwaway_database, "upgrade", "head")
    checked = _alembic(throwaway_database, "check")

    assert upgraded.returncode == 0, upgraded.stderr
    assert checked.returncode == 0, checked.stdout + checked.stderr
    with engine.connect() as connection:
        version = connection.execute(
            text("SELECT series_version FROM portfolios_portfolio WHERE id = :p"),
            {"p": portfolio},
        ).scalar_one()
        row = connection.execute(
            text(
                "SELECT value, holdings_value, net_deposits, transaction_cost,"
                " dividend_income FROM portfolios_daily WHERE portfolio_id = :p"
            ),
            {"p": portfolio},
        ).one()
    engine.dispose()
    assert version == 0
    assert row[0] == 1000
    assert tuple(row[1:]) == (None, None, None, None)

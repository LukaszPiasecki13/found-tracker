"""Portfolios repositories on PostgreSQL. Nothing is committed: the rows are
flushed inside the test session's transaction and rolled back at the end."""

from datetime import UTC, date, datetime
from decimal import Decimal

import pytest
from sqlalchemy import inspect, select
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import Session

from app.conftest import IntegrationData
from app.modules.assets.models import Asset, Currency
from app.modules.core_data.models import User
from app.modules.portfolios.exceptions import (
    OperationNotFoundError,
    PortfolioNotFoundError,
)
from app.modules.portfolios.models import MarketCursor, Portfolio, PortfolioDaily
from app.modules.portfolios.repositories import (
    OperationRepository,
    PortfolioRepository,
    PositionRepository,
)
from app.modules.portfolios.repositories.daily import DailyRepository
from app.modules.portfolios.repositories.market_cursor import MarketCursorRepository
from app.modules.portfolios.tests.integration.conftest import QueryCounter

D = Decimal
WHEN = datetime(2025, 3, 1, 12, tzinfo=UTC)


@pytest.fixture
def owner(integration_session: Session, integration_data: IntegrationData) -> User:
    user = User(
        email=f"{integration_data.value('repo')}@example.com", password_hash="x"
    )
    integration_session.add(user)
    integration_session.flush()
    return user


@pytest.fixture
def portfolio(
    integration_session: Session,
    integration_data: IntegrationData,
    owner: User,
    seeded_currency: Currency,
) -> Portfolio:
    return PortfolioRepository(integration_session).create(
        owner_id=owner.id,
        name=integration_data.value("repo"),
        base_currency_id=seeded_currency.id,
    )


def _operation(
    repo: OperationRepository, portfolio: Portfolio, when: datetime, notes: str
) -> int:
    return repo.create(
        portfolio_id=portfolio.id,
        asset_id=None,
        operation_type="deposit",
        quantity=D("0"),
        price=D("0"),
        amount=D("1"),
        fee=D("0"),
        fx_rate=D("1"),
        notes=notes,
        operation_date=when,
    ).id


def test_history_is_ordered_by_date_then_created_at_then_id(
    integration_session: Session, portfolio: Portfolio
) -> None:
    repo = OperationRepository(integration_session)
    later = _operation(repo, portfolio, WHEN, "later")
    first_tie = _operation(repo, portfolio, datetime(2025, 2, 1, tzinfo=UTC), "a")
    second_tie = _operation(repo, portfolio, datetime(2025, 2, 1, tzinfo=UTC), "b")

    history = repo.list_by_portfolio(portfolio.id)

    # Same transaction: equal `created_at` (now()), so `id` breaks the tie.
    assert [op.id for op in history] == [first_tie, second_tie, later]


def test_reads_are_scoped_to_the_owner(
    integration_session: Session, portfolio: Portfolio, owner: User
) -> None:
    portfolios = PortfolioRepository(integration_session)
    operations = OperationRepository(integration_session)
    operation_id = _operation(operations, portfolio, WHEN, "x")
    stranger = owner.id + 1_000_000

    assert portfolios.find_owned(portfolio.id, owner.id) is portfolio
    assert portfolios.find_owned(portfolio.id, stranger) is None
    assert portfolios.list_by_owner(stranger) == []
    with pytest.raises(PortfolioNotFoundError):
        portfolios.get_by_owner_and_name(stranger, portfolio.name)
    assert operations.find_owned(operation_id, owner.id) is not None
    with pytest.raises(OperationNotFoundError):
        operations.get_owned(operation_id, stranger)
    assert operations.list_by_owner(stranger) == []


def test_numeric_columns_round_on_write(
    integration_session: Session, portfolio: Portfolio, seeded_asset: Asset
) -> None:
    position = PositionRepository(integration_session).create(
        portfolio_id=portfolio.id,
        asset_id=seeded_asset.id,
        quantity=D("3"),
        average_buy_price=D("31") / D("3"),
        average_fx_rate=D("1"),
        total_fees=D("0.125"),
        total_dividends=D("0"),
    )
    portfolio.cash_balance = D("1.23456")
    PortfolioRepository(integration_session).update(portfolio)

    assert position.average_buy_price == D("10.333333333")
    assert position.total_fees == D("0.13")
    assert portfolio.cash_balance == D("1.235")


def test_valued_reads_load_positions_assets_and_currencies_eagerly(
    integration_session: Session, portfolio: Portfolio, seeded_asset: Asset
) -> None:
    PositionRepository(integration_session).create(
        portfolio_id=portfolio.id,
        asset_id=seeded_asset.id,
        quantity=D("1"),
        average_buy_price=D("1"),
        average_fx_rate=D("1"),
        total_fees=D("0"),
        total_dividends=D("0"),
    )
    integration_session.expire_all()

    [loaded] = PortfolioRepository(integration_session).list_by_owner(
        portfolio.owner_id
    )

    assert {"positions", "base_currency"}.isdisjoint(inspect(loaded).unloaded)
    [position] = loaded.positions
    assert "asset" not in inspect(position).unloaded
    assert {"currency", "asset_class"}.isdisjoint(inspect(position.asset).unloaded)


def test_reads_refresh_a_portfolio_already_in_the_session(
    integration_session: Session, portfolio: Portfolio, seeded_asset: Asset
) -> None:
    portfolios = PortfolioRepository(integration_session)
    loaded = portfolios.get_owned(portfolio.id, portfolio.owner_id)
    assert loaded.positions == []

    PositionRepository(integration_session).create(
        portfolio_id=portfolio.id,
        asset_id=seeded_asset.id,
        quantity=D("1"),
        average_buy_price=D("1"),
        average_fx_rate=D("1"),
        total_fees=D("0"),
        total_dividends=D("0"),
    )

    again = portfolios.get_owned(portfolio.id, portfolio.owner_id)
    assert again is loaded
    assert [p.asset_id for p in again.positions] == [seeded_asset.id]


def test_failed_transaction_rolls_everything_back(
    integration_session: Session, portfolio: Portfolio
) -> None:
    repo = PortfolioRepository(integration_session)
    portfolio_id, owner_id = portfolio.id, portfolio.owner_id

    with pytest.raises(RuntimeError), repo.transaction():
        portfolio.cash_balance = D("5")
        repo.update(portfolio)
        raise RuntimeError("boom")

    assert repo.find_owned(portfolio_id, owner_id) is None  # creation undone too


def _two_more_portfolios(
    session: Session,
    data: IntegrationData,
    owner: User,
    currency: Currency,
) -> list[Portfolio]:
    repo = PortfolioRepository(session)
    return [
        repo.create(
            owner_id=owner.id,
            name=data.value(f"more{index}"),
            base_currency_id=currency.id,
        )
        for index in range(2)
    ]


def test_list_by_portfolios_matches_list_by_portfolio(
    integration_session: Session,
    integration_data: IntegrationData,
    owner: User,
    portfolio: Portfolio,
    seeded_currency: Currency,
    seeded_asset: Asset,
    query_counter: QueryCounter,
) -> None:
    second, empty = _two_more_portfolios(
        integration_session, integration_data, owner, seeded_currency
    )
    repo = OperationRepository(integration_session)
    # Dates out of order and a tie, in two portfolios.
    for target, days in ((portfolio, (5, 2, 2)), (second, (3, 1))):
        for day in days:
            repo.create(
                portfolio_id=target.id,
                asset_id=seeded_asset.id,
                operation_type="buy",
                quantity=D("1"),
                price=D("1"),
                amount=None,
                fee=D("0"),
                fx_rate=D("1"),
                notes=f"{target.id}-{day}",
                operation_date=datetime(2025, 2, day, tzinfo=UTC),
            )
    expected = {
        target.id: [op.id for op in repo.list_by_portfolio(target.id)]
        for target in (portfolio, second)
    }
    integration_session.expunge_all()
    query_counter.reset()

    loaded = repo.list_by_portfolios([portfolio.id, second.id, empty.id])

    assert query_counter.count == 2  # the operations, then their assets in one query
    assert {key: [op.id for op in ops] for key, ops in loaded.items()} == {
        **expected,
        empty.id: [],
    }
    query_counter.reset()
    assert [op.asset.ticker for ops in loaded.values() for op in ops]
    assert query_counter.count == 0  # assets came with the operations


def test_list_by_portfolios_of_nothing_makes_no_query(
    integration_session: Session, query_counter: QueryCounter
) -> None:
    assert OperationRepository(integration_session).list_by_portfolios([]) == {}
    assert query_counter.count == 0


def test_last_rows_returns_the_latest_row_per_portfolio(
    integration_session: Session,
    integration_data: IntegrationData,
    owner: User,
    portfolio: Portfolio,
    seeded_currency: Currency,
    query_counter: QueryCounter,
) -> None:
    second, without_rows = _two_more_portfolios(
        integration_session, integration_data, owner, seeded_currency
    )
    daily = DailyRepository(integration_session)
    for target, days in ((portfolio, (1, 2, 3)), (second, (1, 2))):
        daily.add_many(
            PortfolioDaily(
                portfolio_id=target.id,
                day=date(2025, 2, day),
                value=D("1"),
                cash=D("0"),
                inflow=D("0"),
                outflow=D("0"),
                r_day=D("0"),
                twr_index=D("1"),
            )
            for day in days
        )
    query_counter.reset()

    latest = daily.last_rows([portfolio.id, second.id, without_rows.id])

    assert query_counter.count == 1
    assert {key: row.day for key, row in latest.items()} == {
        portfolio.id: date(2025, 2, 3),
        second.id: date(2025, 2, 2),
    }
    query_counter.reset()

    before = daily.last_rows(
        [portfolio.id, second.id], before={portfolio.id: date(2025, 2, 3)}
    )

    assert query_counter.count == 1
    assert {key: row.day for key, row in before.items()} == {
        portfolio.id: date(2025, 2, 2),
        second.id: date(2025, 2, 2),
    }
    assert daily.last_rows([]) == {}


# --- the series, the marks and the market cursor (ADR-0025) ---


def _daily_row(portfolio: Portfolio, day: date) -> PortfolioDaily:
    return PortfolioDaily(
        portfolio_id=portfolio.id,
        day=day,
        value=D("1"),
        cash=D("0"),
        inflow=D("0"),
        outflow=D("0"),
        r_day=D("0"),
        twr_index=D("1"),
    )


def test_list_range_orders_rows_per_portfolio(
    integration_session: Session,
    integration_data: IntegrationData,
    owner: User,
    portfolio: Portfolio,
    seeded_currency: Currency,
    query_counter: QueryCounter,
) -> None:
    second, empty = _two_more_portfolios(
        integration_session, integration_data, owner, seeded_currency
    )
    daily = DailyRepository(integration_session)
    daily.add_many(
        _daily_row(target, date(2025, 2, day))
        for target, days in ((portfolio, (4, 2, 3, 9)), (second, (3, 1)))
        for day in days
    )
    query_counter.reset()

    rows = daily.list_range(
        [portfolio.id, second.id, empty.id], date(2025, 2, 2), date(2025, 2, 5)
    )

    assert query_counter.count == 1
    assert {pid: [row.day.day for row in found] for pid, found in rows.items()} == {
        portfolio.id: [2, 3, 4],
        second.id: [3],
        empty.id: [],
    }
    assert daily.list_range([], date(2025, 2, 2), date(2025, 2, 5)) == {}
    assert daily.list_range([portfolio.id], date(2025, 2, 5), date(2025, 2, 2)) == {
        portfolio.id: []
    }


def test_series_columns_round_trip_with_nulls(
    integration_session: Session, portfolio: Portfolio
) -> None:
    daily = DailyRepository(integration_session)
    full = _daily_row(portfolio, date(2025, 2, 1))
    full.holdings_value = D("1234.123456789012")
    full.net_deposits = D("1000")
    full.transaction_cost = D("2.5")
    full.dividend_income = D("0")
    daily.add_many([full, _daily_row(portfolio, date(2025, 2, 2))])
    integration_session.expire_all()

    first, second = daily.list_range(
        [portfolio.id], date(2025, 2, 1), date(2025, 2, 2)
    )[portfolio.id]

    assert first.holdings_value == D("1234.123456789012")
    assert (second.holdings_value, second.net_deposits) == (None, None)


def test_mark_dirty_from_keeps_earliest(
    integration_session: Session,
    integration_data: IntegrationData,
    owner: User,
    portfolio: Portfolio,
    seeded_currency: Currency,
) -> None:
    marked, clean = _two_more_portfolios(
        integration_session, integration_data, owner, seeded_currency
    )
    repo = PortfolioRepository(integration_session)
    portfolio.dirty_from = date(2025, 2, 10)
    marked.dirty_from = date(2025, 2, 1)
    repo.update(portfolio)
    repo.update(marked)

    repo.mark_dirty_from([portfolio.id, marked.id, clean.id], date(2025, 2, 5))
    repo.mark_dirty_from([], date(2025, 2, 5))

    found = {
        p.id: p.dirty_from
        for p in repo.list_by_owner(owner.id)
        if p.id in {portfolio.id, marked.id, clean.id}
    }
    assert found == {
        portfolio.id: date(2025, 2, 5),
        marked.id: date(2025, 2, 1),
        clean.id: date(2025, 2, 5),
    }


def _buy(repo: OperationRepository, portfolio: Portfolio, asset: Asset) -> None:
    repo.create(
        portfolio_id=portfolio.id,
        asset_id=asset.id,
        operation_type="buy",
        quantity=D("1"),
        price=D("1"),
        amount=None,
        fee=D("0"),
        fx_rate=D("1"),
        notes="",
        operation_date=WHEN,
    )


def test_portfolio_ids_with_asset_and_pair(
    integration_session: Session,
    integration_data: IntegrationData,
    currency_codes: object,
    owner: User,
    seeded_currency: Currency,
    seeded_asset: Asset,
) -> None:
    other_currency = Currency(code=currency_codes.new())  # type: ignore[attr-defined]
    integration_session.add(other_currency)
    integration_session.flush()
    foreign_asset = Asset(
        ticker=integration_data.value("FX")[:20],
        name="Foreign",
        asset_class_id=seeded_asset.asset_class_id,
        currency_id=other_currency.id,
    )
    integration_session.add(foreign_asset)
    integration_session.flush()
    repo = PortfolioRepository(integration_session)
    home = repo.create(
        owner_id=owner.id,
        name=integration_data.value("home"),
        base_currency_id=other_currency.id,
    )
    abroad = repo.create(
        owner_id=owner.id,
        name=integration_data.value("abroad"),
        base_currency_id=seeded_currency.id,
    )
    unrelated = repo.create(
        owner_id=owner.id,
        name=integration_data.value("unrelated"),
        base_currency_id=other_currency.id,
    )
    operations = OperationRepository(integration_session)
    _buy(operations, home, seeded_asset)
    _buy(operations, abroad, foreign_asset)
    _buy(operations, unrelated, foreign_asset)

    assert operations.portfolio_ids_with_asset(foreign_asset.id) == sorted(
        [abroad.id, unrelated.id]
    )
    pair = (seeded_currency.id, other_currency.id)
    assert operations.portfolio_ids_with_currency_pair(*pair) == sorted(
        [home.id, abroad.id]
    )
    # The pair's order does not matter.
    assert operations.portfolio_ids_with_currency_pair(pair[1], pair[0]) == sorted(
        [home.id, abroad.id]
    )


def test_market_cursor_repository_lock_and_advance(
    integration_session: Session,
) -> None:
    repo = MarketCursorRepository(integration_session)
    start = repo.current()

    first = repo.lock()
    again = repo.lock()
    repo.advance(start + 5)
    repo.advance(start + 2)

    assert first is again
    assert integration_session.query(MarketCursor).count() == 1
    assert repo.current() == start + 5
    compiled = str(
        select(MarketCursor).with_for_update().compile(dialect=postgresql.dialect())
    )
    assert "FOR UPDATE" in compiled

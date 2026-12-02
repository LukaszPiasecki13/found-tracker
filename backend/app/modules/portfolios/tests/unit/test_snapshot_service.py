"""`SnapshotService` - daily rows rebuilt in the background and the
time-weighted return read from them (ADR-0004, ADR-0016, ADR-0024) with mocked
repositories, a fake price series and an in-memory `portfolios_daily`."""

from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from functools import partial
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest

from app.core.market_data import MarketDataUnavailableError
from app.infrastructure.sql.repository import SQLRepository
from app.modules.portfolios.domain import (
    SERIES_VERSION,
    DailyRow,
    DailySeriesBuilder,
    DailySnapshotBuilder,
    PortfolioLedger,
    SeriesRow,
)
from app.modules.portfolios.models import PortfolioDaily
from app.modules.portfolios.services import daily_series, snapshots
from app.modules.portfolios.services.daily_series import (
    DailySeriesWriter,
    SeriesRowsBuilder,
)
from app.modules.portfolios.services.snapshots import (
    TWR_PENDING,
    SnapshotService,
    TwrResult,
)

D = Decimal
TODAY = date(2026, 1, 9)
ASSET = SimpleNamespace(id=5, currency_id=1)


def _at(day: date) -> datetime:
    return datetime(day.year, day.month, day.day, 12, tzinfo=UTC)


def _operation(
    operation_type: str, day: date, operation_id: int, **values: Any
) -> SimpleNamespace:
    fields: dict[str, Any] = {
        "id": operation_id,
        "operation_type": operation_type,
        "asset_id": None,
        "asset": None,
        "quantity": D("0"),
        "price": D("0"),
        "amount": None,
        "fee": D("0"),
        "fx_rate": D("1"),
        "ratio": None,
        "operation_date": _at(day),
    }
    fields.update(values)
    return SimpleNamespace(**fields)


def _deposit(day: date, amount: str, operation_id: int = 1) -> SimpleNamespace:
    return _operation("deposit", day, operation_id, amount=D(amount))


def _buy(
    day: date,
    quantity: str,
    price: str,
    operation_id: int = 2,
    asset: SimpleNamespace = ASSET,
) -> SimpleNamespace:
    return _operation(
        "buy",
        day,
        operation_id,
        asset_id=asset.id,
        asset=asset,
        quantity=D(quantity),
        price=D(price),
    )


def _portfolio(**values: Any) -> SimpleNamespace:
    fields: dict[str, Any] = {
        "id": 1,
        "owner_id": 7,
        "base_currency_id": 1,
        "dirty_from": None,
        "series_version": SERIES_VERSION,
        "base_currency": SimpleNamespace(code="PLN"),
        "positions": [],
    }
    fields.update(values)
    return SimpleNamespace(**fields)


def _series(closes: Callable[[date], Decimal]) -> Callable[..., SimpleNamespace]:
    """`PriceService.series(fill="forward")` with a close for every day."""

    def series(
        asset_id: int,
        *,
        from_date: date,
        to_date: date,
        fill: str,
        source: str | None = None,
    ) -> SimpleNamespace:
        days = [
            from_date + timedelta(days=i) for i in range((to_date - from_date).days + 1)
        ]
        return SimpleNamespace(
            items=[SimpleNamespace(day=day, close=closes(day)) for day in days]
        )

    return series


def _closes(day: date) -> Decimal:
    """100 until the 6th, 110 from the 7th on."""
    return D("100") if day <= date(2026, 1, 6) else D("110")


@pytest.fixture(autouse=True)
def _forget_unfillable_gaps() -> None:
    snapshots._UNFILLABLE.clear()
    daily_series._SERIES_GAPS.clear()


@pytest.fixture
def fx_rates() -> MagicMock:
    """No stored exchange rate unless a test installs some."""
    fx_rates = MagicMock()
    fx_rates.history.return_value = []
    return fx_rates


@pytest.fixture
def stored() -> list[PortfolioDaily]:
    return []


@pytest.fixture
def daily_repo(session: MagicMock, stored: list[PortfolioDaily]) -> MagicMock:
    repo = MagicMock()
    repo.commit = session.commit
    repo.rollback = session.rollback
    repo.transaction = partial(SQLRepository.transaction, repo)
    repo.recover_on_db_error = partial(SQLRepository.recover_on_db_error, repo)

    def last_row(
        portfolio_id: int, *, before: date | None = None
    ) -> PortfolioDaily | None:
        rows = [row for row in stored if before is None or row.day < before]
        return max(rows, key=lambda row: row.day, default=None)

    def delete_from(portfolio_id: int, day: date) -> None:
        stored[:] = [row for row in stored if row.day < day]

    repo.last_row.side_effect = last_row
    repo.delete_from.side_effect = delete_from
    repo.add_many.side_effect = lambda rows: stored.extend(rows)
    return repo


@pytest.fixture
def prices() -> MagicMock:
    prices = MagicMock()
    prices.series.side_effect = _series(_closes)
    # Every asset has closes unless a test says otherwise.
    prices.latest_quotes.side_effect = lambda assets: {
        a.id: SimpleNamespace(source="yahoo") for a in assets
    }
    # ... and a stored close on every day it is asked about.
    prices.find_close.side_effect = lambda asset_id, day: SimpleNamespace(
        price_date=day
    )
    return prices


@pytest.fixture
def market_data() -> MagicMock:
    return MagicMock()


@pytest.fixture
def history() -> list[SimpleNamespace]:
    """Deposit 1000 and buy 10 at 100 on 5 January."""
    return [_deposit(date(2026, 1, 5), "1000"), _buy(date(2026, 1, 5), "10", "100")]


@pytest.fixture
def portfolio(portfolio_repo: MagicMock) -> Any:
    portfolio = _portfolio()
    portfolio_repo.get_owned.return_value = portfolio
    return portfolio


@pytest.fixture
def today() -> list[date]:
    return [TODAY]


@pytest.fixture
def service(
    portfolio_repo: MagicMock,
    daily_repo: MagicMock,
    operation_repo: MagicMock,
    prices: MagicMock,
    market_data: MagicMock,
    fx_rates: MagicMock,
    history: list[SimpleNamespace],
    portfolio: Any,
    today: list[date],
) -> SnapshotService:
    operation_repo.list_by_portfolio.side_effect = lambda _: list(history)
    return SnapshotService(
        portfolio_repo,
        daily_repo,
        operation_repo,
        prices,
        market_data,
        DailySnapshotBuilder(PortfolioLedger()),
        DailySeriesWriter(
            daily_repo,
            operation_repo,
            SeriesRowsBuilder(DailySeriesBuilder(), prices, fx_rates),
            market_data,
        ),
        today=lambda: today[0],
    )


def _read(
    service: SnapshotService, portfolio: Any, value: Decimal | None
) -> TwrResult | None:
    """The background rebuild, then the read a request makes."""
    service.refresh(portfolio)
    return service.twr(portfolio, value)


def test_a_cold_read_builds_every_day_up_to_yesterday(
    service: SnapshotService,
    portfolio: Any,
    market_data: MagicMock,
    stored: list[PortfolioDaily],
    session: MagicMock,
) -> None:
    # Today the portfolio is worth 1210: +10% on top of the stored +10%.
    result = _read(service, portfolio, D("1210"))

    assert result is not None
    assert result.pct == D("21")
    assert result.method == "daily_pp_v1"
    assert [row.day for row in stored] == [date(2026, 1, d) for d in (5, 6, 7, 8)]
    assert [row.value for row in stored] == [D("1000"), D("1000"), D("1100"), D("1100")]
    assert stored[-1].twr_index == D("1.1")
    assert portfolio.dirty_from is None
    [call] = market_data.backfill_closes.call_args_list
    assets, start, end = call.args
    assert [asset.id for asset in assets] == [ASSET.id]
    assert (start, end) == (date(2026, 1, 5) - timedelta(days=10), TODAY)
    session.commit.assert_called_once()


def test_a_current_portfolio_is_not_rebuilt_nor_refetched(
    service: SnapshotService,
    portfolio: Any,
    market_data: MagicMock,
    stored: list[PortfolioDaily],
    session: MagicMock,
) -> None:
    _read(service, portfolio, D("1210"))
    market_data.reset_mock()
    session.reset_mock()
    rows_before = list(stored)

    result = _read(service, portfolio, D("1100"))

    assert result is not None
    assert result.pct == D("10")
    market_data.backfill_closes.assert_not_called()
    session.commit.assert_not_called()
    assert stored == rows_before


def test_a_new_day_adds_only_that_day(
    service: SnapshotService,
    portfolio: Any,
    market_data: MagicMock,
    stored: list[PortfolioDaily],
    today: list[date],
) -> None:
    _read(service, portfolio, D("1100"))
    first_rows = list(stored)
    market_data.reset_mock()
    today[0] = date(2026, 1, 10)

    result = _read(service, portfolio, D("1100"))

    assert result is not None
    assert [row.day for row in stored] == [date(2026, 1, d) for d in (5, 6, 7, 8, 9)]
    assert stored[:4] == first_rows
    [call] = market_data.backfill_closes.call_args_list
    # Only the missing day (with the lookback a forward fill needs).
    assert call.args[1:] == (date(2026, 1, 9) - timedelta(days=10), date(2026, 1, 10))


def test_dirty_from_rebuilds_from_that_day_on_and_clears_the_mark(
    service: SnapshotService,
    portfolio: Any,
    stored: list[PortfolioDaily],
    history: list[SimpleNamespace],
) -> None:
    _read(service, portfolio, D("1100"))
    untouched = list(stored[:2])
    # A deposit of 500 on the 7th is recorded: the 7th on is stale.
    history.append(_deposit(date(2026, 1, 7), "500", operation_id=3))
    portfolio.dirty_from = date(2026, 1, 7)

    result = _read(service, portfolio, D("1600"))

    assert result is not None
    assert portfolio.dirty_from is None
    assert stored[:2] == untouched
    assert [row.day for row in stored] == [date(2026, 1, d) for d in (5, 6, 7, 8)]
    assert stored[2].inflow == D("500")
    assert stored[2].value == D("1600")
    # The 500 deposited on the 7th sits in cash that day, so the +10% on the
    # shares counts on 1000 of the 1500 at work: 1600 / 1500 = +6.67%.
    assert round(result.pct, 4) == D("6.6667")


def test_a_back_dated_change_before_the_first_row_rebuilds_everything(
    service: SnapshotService,
    portfolio: Any,
    stored: list[PortfolioDaily],
    history: list[SimpleNamespace],
) -> None:
    _read(service, portfolio, D("1100"))
    history.insert(0, _deposit(date(2026, 1, 3), "100", operation_id=9))
    portfolio.dirty_from = date(2026, 1, 3)

    _read(service, portfolio, D("1100"))

    assert stored[0].day == date(2026, 1, 3)
    assert stored[0].value == D("100")
    assert portfolio.dirty_from is None


def test_an_asset_in_another_currency_is_converted_at_its_last_trade_rate(
    service: SnapshotService,
    portfolio: Any,
    history: list[SimpleNamespace],
    stored: list[PortfolioDaily],
) -> None:
    # A USD share in a portfolio kept in PLN: bought at 4 PLN per USD.
    foreign = SimpleNamespace(id=6, currency_id=2, currency=SimpleNamespace(code="USD"))
    history[:] = [
        _deposit(date(2026, 1, 5), "4000"),
        _operation(
            "buy",
            date(2026, 1, 5),
            2,
            asset_id=foreign.id,
            asset=foreign,
            quantity=D("10"),
            price=D("100"),
            fx_rate=D("4"),
        ),
    ]

    result = _read(service, portfolio, D("4400"))

    assert result is not None
    # 10 shares at 100 -> 110 USD from the 7th, valued at the 4 PLN of the trade.
    assert [row.value for row in stored] == [D("4000"), D("4000"), D("4400"), D("4400")]
    # Today is built the same way (not from the 4400 handed in), so no jump.
    assert result.pct == D("10")
    assert result.method == "daily_pp_v1+trade_fx"


def test_without_operations_or_a_current_value_there_is_no_return(
    service: SnapshotService,
    portfolio: Any,
    history: list[SimpleNamespace],
) -> None:
    assert service.twr(portfolio, None) is None
    history.clear()
    assert service.twr(portfolio, D("0")) is None


def test_a_gap_in_the_closes_of_a_held_asset_gives_no_return_and_stores_nothing(
    service: SnapshotService,
    portfolio: Any,
    prices: MagicMock,
    stored: list[PortfolioDaily],
    session: MagicMock,
) -> None:
    # The asset has closes, but the series skips a day it was held.
    def series(
        asset_id: int, *, from_date: date, to_date: date, fill: str
    ) -> SimpleNamespace:
        return SimpleNamespace(
            items=[SimpleNamespace(day=date(2026, 1, 5), close=D("100"))]
        )

    prices.series.side_effect = series

    assert _read(service, portfolio, D("1100")) is None

    assert stored == []
    session.rollback.assert_called_once()
    session.commit.assert_not_called()


def test_an_asset_without_any_close_is_valued_at_its_last_trade_price(
    service: SnapshotService,
    portfolio: Any,
    prices: MagicMock,
    history: list[SimpleNamespace],
    stored: list[PortfolioDaily],
) -> None:
    # A ticker the provider does not know, bought and sold again: never priced.
    unknown = SimpleNamespace(id=9, currency_id=1)
    history[:] = [
        _deposit(date(2026, 1, 5), "1000"),
        _buy(date(2026, 1, 5), "10", "100", asset=unknown),
        _operation(
            "sell",
            date(2026, 1, 7),
            3,
            asset_id=unknown.id,
            asset=unknown,
            quantity=D("10"),
            price=D("120"),
        ),
    ]
    prices.series.side_effect = lambda *_, **__: SimpleNamespace(items=[])
    prices.latest_quotes.side_effect = lambda assets: {}

    result = _read(service, portfolio, D("1200"))

    assert result is not None
    # 1000 held at the 100 paid, then 1200 in cash after the sale at 120.
    assert [row.value for row in stored] == [D("1000"), D("1000"), D("1200"), D("1200")]
    assert result.pct == D("20")
    assert result.method == "daily_pp_v1+last_trade"


def test_an_asset_without_any_close_that_is_still_held_is_valued_at_its_last_trade(
    service: SnapshotService,
    portfolio: Any,
    prices: MagicMock,
    history: list[SimpleNamespace],
    stored: list[PortfolioDaily],
) -> None:
    unknown = SimpleNamespace(id=9, currency_id=1)
    history[:] = [
        _deposit(date(2026, 1, 5), "1000"),
        _buy(date(2026, 1, 5), "10", "100", asset=unknown),
    ]
    portfolio.positions = [SimpleNamespace(asset_id=unknown.id)]
    prices.series.side_effect = lambda *_, **__: SimpleNamespace(items=[])
    prices.latest_quotes.side_effect = lambda assets: {}

    # The live valuation (here 0, the stored price of an unknown asset) is not
    # what today is built from.
    result = _read(service, portfolio, D("0"))

    assert result is not None
    assert result.pct == 0
    assert result.method == "daily_pp_v1+last_trade"
    assert len(stored) == 4


def test_both_approximations_name_themselves(
    service: SnapshotService,
    portfolio: Any,
    prices: MagicMock,
    history: list[SimpleNamespace],
) -> None:
    unknown = SimpleNamespace(id=9, currency_id=2, currency=SimpleNamespace(code="USD"))
    history[:] = [
        _deposit(date(2026, 1, 5), "4000"),
        _operation(
            "buy",
            date(2026, 1, 5),
            2,
            asset_id=unknown.id,
            asset=unknown,
            quantity=D("10"),
            price=D("100"),
            fx_rate=D("4"),
        ),
    ]
    prices.series.side_effect = lambda *_, **__: SimpleNamespace(items=[])
    prices.latest_quotes.side_effect = lambda assets: {}

    result = _read(service, portfolio, D("4000"))

    assert result is not None
    assert result.method == "daily_pp_v1+last_trade+trade_fx"


def test_a_provider_failure_stores_nothing_and_the_read_keeps_the_stored_closes(
    service: SnapshotService,
    portfolio: Any,
    market_data: MagicMock,
    stored: list[PortfolioDaily],
) -> None:
    market_data.backfill_closes.side_effect = MarketDataUnavailableError("down")

    assert service.refresh(portfolio) is False

    assert stored == []
    # The read never needed the provider: it builds from the stored closes.
    result = service.twr(portfolio, D("1210"))
    assert result is not None
    assert result.pct == D("21")


def test_a_portfolio_marked_dirty_meanwhile_is_left_for_the_next_read(
    service: SnapshotService,
    portfolio: Any,
    portfolio_repo: MagicMock,
    stored: list[PortfolioDaily],
) -> None:
    # Under the row lock the portfolio turns out to have been written in between.
    portfolio_repo.get_owned.return_value = _portfolio(dirty_from=date(2026, 1, 6))

    assert service.refresh(portfolio) is False

    assert stored == []


def test_a_portfolio_whose_first_day_is_today_has_nothing_stored_yet(
    service: SnapshotService,
    portfolio: Any,
    history: list[SimpleNamespace],
    market_data: MagicMock,
    stored: list[PortfolioDaily],
) -> None:
    history[:] = [_deposit(TODAY, "500")]

    result = _read(service, portfolio, D("500"))

    assert result is not None
    assert result.pct == 0
    assert stored == []
    market_data.backfill_closes.assert_not_called()


def test_a_flow_of_today_is_not_a_gain(
    service: SnapshotService,
    portfolio: Any,
    history: list[SimpleNamespace],
) -> None:
    _read(service, portfolio, D("1100"))
    history.append(_deposit(TODAY, "100", operation_id=3))

    # 1100 yesterday, +100 deposited today, 1200 now: no gain today.
    result = _read(service, portfolio, D("1200"))

    assert result is not None
    assert result.pct == D("10")


def test_a_mark_on_a_portfolio_whose_first_day_is_now_today_drops_the_stale_rows(
    service: SnapshotService,
    portfolio: Any,
    history: list[SimpleNamespace],
    stored: list[PortfolioDaily],
) -> None:
    _read(service, portfolio, D("1100"))
    # The old operations are deleted and a new deposit lands today.
    history[:] = [_deposit(TODAY, "500")]
    portfolio.dirty_from = date(2026, 1, 5)

    result = _read(service, portfolio, D("500"))

    assert result is not None
    assert result.pct == 0
    assert stored == []
    assert portfolio.dirty_from is None


def test_a_deposit_dated_in_the_future_is_not_a_gain(
    service: SnapshotService, portfolio: Any, history: list[SimpleNamespace]
) -> None:
    _read(service, portfolio, D("1100"))
    # Booked ahead: the ledger and the valuation already hold it.
    history.append(_deposit(TODAY + timedelta(days=1), "500", operation_id=3))

    result = _read(service, portfolio, D("1600"))

    assert result is not None
    assert result.pct == D("10")


def test_a_mark_cleared_by_a_concurrent_rebuild_is_current_not_unknown(
    service: SnapshotService, portfolio: Any, portfolio_repo: MagicMock
) -> None:
    _read(service, portfolio, D("1100"))
    portfolio.dirty_from = date(2026, 1, 6)
    # Under the lock the other request has already rebuilt and cleared it.
    portfolio_repo.get_owned.return_value = _portfolio(dirty_from=None)

    result = _read(service, portfolio, D("1100"))

    assert result is not None
    assert result.pct == D("10")


def test_a_database_error_rolls_the_session_back_and_gives_no_return(
    service: SnapshotService,
    portfolio: Any,
    daily_repo: MagicMock,
    session: MagicMock,
) -> None:
    """Regression: a failed read (statement timeout) outside `transaction()`
    left the session's transaction aborted, so the next portfolio of the same
    list request failed with a 500. The session is rolled back now."""
    from sqlalchemy.exc import OperationalError

    daily_repo.last_row.side_effect = OperationalError("SELECT", {}, None)

    assert service.twr(portfolio, D("1100")) is None

    session.rollback.assert_called_once()


def test_a_stale_read_builds_in_memory_and_never_calls_the_provider(
    service: SnapshotService,
    portfolio: Any,
    market_data: MagicMock,
    stored: list[PortfolioDaily],
    session: MagicMock,
) -> None:
    result = service.twr(portfolio, D("1210"))

    # The same return the background rebuild gives, with nothing stored.
    assert result == TwrResult(D("21"))
    assert stored == []
    assert market_data.method_calls == []
    session.commit.assert_not_called()


def test_a_read_completes_only_the_days_after_the_stored_rows(
    service: SnapshotService,
    portfolio: Any,
    market_data: MagicMock,
    stored: list[PortfolioDaily],
    today: list[date],
) -> None:
    service.refresh(portfolio)
    rows = list(stored)
    market_data.reset_mock()
    today[0] = date(2026, 1, 12)

    result = service.twr(portfolio, D("1100"))

    assert result is not None
    assert result.pct == D("10")
    assert stored == rows
    assert market_data.method_calls == []


@pytest.mark.parametrize(
    "stored_close",
    [None, SimpleNamespace(price_date=date(2026, 1, 5) - timedelta(days=11))],
    ids=["no-close", "close-too-old"],
)
def test_a_held_asset_without_its_history_stored_is_pending(
    service: SnapshotService,
    portfolio: Any,
    prices: MagicMock,
    market_data: MagicMock,
    stored: list[PortfolioDaily],
    stored_close: SimpleNamespace | None,
) -> None:
    # Quoted today, but no close stored near its first trade (5 January).
    prices.find_close.side_effect = lambda asset_id, day: stored_close

    assert service.twr(portfolio, D("1100")) == TWR_PENDING

    prices.find_close.assert_called_once_with(ASSET.id, date(2026, 1, 5))
    assert stored == []
    assert market_data.method_calls == []


def test_an_asset_without_any_close_is_not_pending(
    service: SnapshotService,
    portfolio: Any,
    prices: MagicMock,
    history: list[SimpleNamespace],
) -> None:
    # The provider knows no price at all: the rebuild would not find one either.
    prices.series.side_effect = lambda *_, **__: SimpleNamespace(items=[])
    prices.latest_quotes.side_effect = lambda assets: {}

    result = service.twr(portfolio, D("1000"))

    assert result is not None
    assert not result.pending
    assert result.method == "daily_pp_v1+last_trade"
    prices.find_close.assert_not_called()


def test_refresh_stale_rebuilds_the_owners_portfolios_or_every_one(
    service: SnapshotService,
    portfolio: Any,
    portfolio_repo: MagicMock,
    stored: list[PortfolioDaily],
) -> None:
    portfolio_repo.list_by_owner.return_value = [portfolio]
    portfolio_repo.list_all.return_value = [portfolio]

    assert service.refresh_stale(7) == 1
    portfolio_repo.list_by_owner.assert_called_once_with(7)
    assert stored[-1].day == date(2026, 1, 8)

    assert service.refresh_stale() == 1
    portfolio_repo.list_all.assert_called_once_with()


def test_an_asset_priced_by_hand_is_not_waited_for(
    service: SnapshotService,
    portfolio: Any,
    prices: MagicMock,
    stored: list[PortfolioDaily],
) -> None:
    # A manual price has no provider history the background job could fetch.
    prices.latest_quotes.side_effect = lambda assets: {
        a.id: SimpleNamespace(source="manual") for a in assets
    }
    prices.find_close.side_effect = lambda asset_id, day: None

    result = service.twr(portfolio, D("1100"))

    assert result is not None
    assert not result.pending
    prices.find_close.assert_not_called()


def test_a_gap_the_provider_could_not_fill_ends_the_waiting_for_the_day(
    service: SnapshotService,
    portfolio: Any,
    prices: MagicMock,
    today: list[date],
) -> None:
    prices.find_close.side_effect = lambda asset_id, day: None  # nothing stored
    # The history has a hole, so the rebuild cannot finish.
    prices.series.side_effect = lambda asset_id, *, from_date, to_date, fill: (
        SimpleNamespace(items=[SimpleNamespace(day=date(2026, 1, 5), close=D("100"))])
    )
    assert service.twr(portfolio, D("1100")) == TWR_PENDING

    assert service.refresh(portfolio) is False

    # The return is unknown now, not pending, until the day is over.
    assert service.twr(portfolio, D("1100")) is None
    today[0] = TODAY + timedelta(days=1)
    assert service.twr(portfolio, D("1100")) == TWR_PENDING


# --- several portfolios at once (`twr_many`) ---

PENDING_ASSET = SimpleNamespace(id=6, currency_id=1)
FOREIGN_ASSET = SimpleNamespace(
    id=7, currency_id=2, currency=SimpleNamespace(code="USD")
)
PRICELESS_ASSET = SimpleNamespace(id=8, currency_id=1)


def _stored_row(day: date, index: str, value: str = "1000") -> SimpleNamespace:
    return SimpleNamespace(
        day=day,
        value=D(value),
        cash=D("0"),
        inflow=D("0"),
        outflow=D("0"),
        r_day=D("0"),
        twr_index=D(index),
    )


class _Scenario:
    """Eight portfolios, each exercising another branch of the return."""

    def __init__(self) -> None:
        d5 = date(2026, 1, 5)
        deposit = _deposit(d5, "1000")
        self.portfolios = {n: _portfolio(id=n) for n in range(1, 9)}
        self.portfolios[2].dirty_from = date(2026, 1, 7)
        self.portfolios[5].base_currency_id = 1
        self.history: dict[int, list[SimpleNamespace]] = {
            1: [deposit, _buy(d5, "10", "100")],
            2: [deposit, _buy(d5, "10", "100")],
            3: [deposit, _buy(d5, "10", "100")],
            4: [deposit, _buy(d5, "10", "100", asset=PENDING_ASSET)],
            5: [deposit, _buy(d5, "10", "100", asset=FOREIGN_ASSET)],
            6: [deposit, _buy(d5, "10", "100", asset=PRICELESS_ASSET)],
            7: [],
            8: [deposit, _buy(d5, "10", "100")],
        }
        self.rows: dict[int, list[SimpleNamespace]] = {
            1: [_stored_row(date(2026, 1, d), "1.1") for d in (5, 6, 7, 8)],
            2: [_stored_row(date(2026, 1, d), "1") for d in (5, 6)],
            3: [_stored_row(date(2026, 1, d), "1") for d in (5, 6)],
        }
        self.values: dict[int, Decimal | None] = {n: D("1210") for n in self.portfolios}
        self.values[8] = None

    def items(self) -> list[tuple[Any, Decimal | None]]:
        return [(self.portfolios[n], self.values[n]) for n in self.portfolios]


@pytest.fixture
def scenario() -> _Scenario:
    return _Scenario()


@pytest.fixture
def many(
    scenario: _Scenario,
    session: MagicMock,
    prices: MagicMock,
    market_data: MagicMock,
    portfolio_repo: MagicMock,
    operation_repo: MagicMock,
) -> SnapshotService:
    daily = MagicMock()
    daily.rollback = session.rollback
    daily.recover_on_db_error = partial(SQLRepository.recover_on_db_error, daily)

    def last_row(
        portfolio_id: int, *, before: date | None = None
    ) -> SimpleNamespace | None:
        rows = [
            row
            for row in scenario.rows.get(portfolio_id, [])
            if before is None or row.day < before
        ]
        return max(rows, key=lambda row: row.day, default=None)

    def last_rows(
        portfolio_ids: list[int], *, before: dict[int, date] | None = None
    ) -> dict[int, SimpleNamespace]:
        found = {}
        for pid in portfolio_ids:
            row = last_row(pid, before=(before or {}).get(pid))
            if row is not None:
                found[pid] = row
        return found

    daily.last_row.side_effect = last_row
    daily.last_rows.side_effect = last_rows
    operation_repo.list_by_portfolio.side_effect = lambda pid: list(
        scenario.history[pid]
    )
    operation_repo.list_by_portfolios.side_effect = lambda ids: {
        pid: list(scenario.history[pid]) for pid in ids
    }
    prices.latest_quotes.side_effect = lambda assets: {
        a.id: SimpleNamespace(source="yahoo")
        for a in assets
        if a.id != PRICELESS_ASSET.id
    }
    prices.find_close.side_effect = lambda asset_id, day: (
        None if asset_id == PENDING_ASSET.id else SimpleNamespace(price_date=day)
    )
    closes = _series(_closes)
    prices.series_many.side_effect = lambda ids, *, from_date, to_date, **kw: {
        asset_id: closes(asset_id, from_date=from_date, to_date=to_date, **kw)
        for asset_id in ids
    }
    return SnapshotService(
        portfolio_repo,
        daily,
        operation_repo,
        prices,
        market_data,
        DailySnapshotBuilder(PortfolioLedger()),
        MagicMock(),
        today=lambda: TODAY,
    )


def test_twr_many_matches_twr_per_portfolio(
    many: SnapshotService, scenario: _Scenario
) -> None:
    expected = {p.id: many.twr(p, value) for p, value in scenario.items()}

    result = many.twr_many(scenario.items())

    assert result == expected
    # The scenario covers every branch: a return, a pending one, none at all.
    assert expected[1] is not None and expected[1].pct is not None
    assert expected[4] == TWR_PENDING
    assert expected[7] is None and expected[8] is None
    assert expected[5] is not None and "trade_fx" in expected[5].method
    assert expected[6] is not None and "last_trade" in expected[6].method
    assert expected[2] == expected[3]


def test_twr_many_loads_everything_in_a_fixed_number_of_calls(
    many: SnapshotService, scenario: _Scenario, prices: MagicMock
) -> None:
    operations = many._operations

    many.twr_many(scenario.items())

    operations.list_by_portfolio.assert_not_called()
    operations.list_by_portfolios.assert_called_once()
    prices.latest_quotes.assert_called_once()
    assert many._daily.last_rows.call_count <= 2
    many._daily.last_row.assert_not_called()


def test_twr_many_of_nothing_loads_nothing(
    many: SnapshotService, prices: MagicMock
) -> None:
    assert many.twr_many([]) == {}

    many._operations.list_by_portfolios.assert_not_called()
    prices.latest_quotes.assert_not_called()


def test_twr_many_falls_back_to_each_portfolio_when_the_batch_load_fails(
    many: SnapshotService, scenario: _Scenario, session: MagicMock
) -> None:
    from sqlalchemy.exc import OperationalError

    expected = {p.id: many.twr(p, value) for p, value in scenario.items()}
    many._daily.last_rows.side_effect = OperationalError("SELECT", {}, None)

    result = many.twr_many(scenario.items())

    assert result == expected
    session.rollback.assert_called()


def test_the_caches_of_one_call_are_not_kept_for_the_next(
    many: SnapshotService, scenario: _Scenario, prices: MagicMock
) -> None:
    many.twr_many(scenario.items())
    calls = prices.series_many.call_count

    many.twr_many(scenario.items())

    assert prices.series_many.call_count == 2 * calls


# --- the chart series stored next to the rows (ADR-0025) ---


def _fx_rows(rate: str, days: list[date]) -> list[SimpleNamespace]:
    return [
        SimpleNamespace(rate_date=day, rate=D(rate), source="nbp", is_synthetic=False)
        for day in days
    ]


def test_rebuild_stores_series_columns_and_version(
    service: SnapshotService, portfolio: Any, stored: list[PortfolioDaily]
) -> None:
    portfolio.series_version = 0

    service.refresh(portfolio)

    assert [row.holdings_value for row in stored] == [D("1000")] * 2 + [D("1100")] * 2
    assert [row.net_deposits for row in stored] == [D("1000")] * 4
    assert [row.transaction_cost for row in stored] == [D("1000")] * 4
    assert [row.dividend_income for row in stored] == [D("0")] * 4
    assert portfolio.series_version == SERIES_VERSION


def test_stale_series_version_triggers_full_rebuild(
    service: SnapshotService,
    portfolio: Any,
    stored: list[PortfolioDaily],
    market_data: MagicMock,
) -> None:
    service.refresh(portfolio)
    # Rows from before the series existed: no series, an old version.
    for row in stored:
        row.holdings_value = None
    portfolio.series_version = 0
    market_data.reset_mock()

    assert service.refresh(portfolio) is True

    assert [row.day for row in stored] == [date(2026, 1, d) for d in (5, 6, 7, 8)]
    assert all(row.holdings_value is not None for row in stored)
    assert portfolio.series_version == SERIES_VERSION
    [call] = market_data.backfill_closes.call_args_list
    assert call.args[1] == date(2026, 1, 5) - timedelta(days=10)


def test_a_current_version_is_not_rebuilt_in_full(
    service: SnapshotService, portfolio: Any, market_data: MagicMock
) -> None:
    service.refresh(portfolio)
    market_data.reset_mock()

    service.refresh(portfolio)

    market_data.backfill_closes.assert_not_called()


def test_full_rebuild_is_skipped_when_another_process_made_the_version_current(
    service: SnapshotService,
    portfolio: Any,
    portfolio_repo: MagicMock,
    stored: list[PortfolioDaily],
) -> None:
    service.refresh(portfolio)
    rows_before = list(stored)
    portfolio.series_version = 0
    fresh = _portfolio(series_version=SERIES_VERSION)
    portfolio_repo.get_owned.return_value = fresh

    assert service.refresh(portfolio) is True

    assert stored == rows_before


def test_missing_input_keeps_card_rows_and_version(
    service: SnapshotService,
    portfolio: Any,
    history: list[SimpleNamespace],
    stored: list[PortfolioDaily],
) -> None:
    foreign = SimpleNamespace(id=6, currency_id=2, currency=SimpleNamespace(code="USD"))
    history[:] = [
        _deposit(date(2026, 1, 5), "4000"),
        _operation(
            "buy",
            date(2026, 1, 5),
            2,
            asset_id=foreign.id,
            asset=foreign,
            quantity=D("10"),
            price=D("100"),
            fx_rate=D("4"),
        ),
    ]
    portfolio.series_version = 0

    assert service.refresh(portfolio) is True

    # The card (TWR) rows are stored; no rate means no holdings value.
    assert [row.value for row in stored] == [D("4000"), D("4000"), D("4400"), D("4400")]
    assert [row.holdings_value for row in stored] == [None] * 4
    assert [row.net_deposits for row in stored] == [D("4000")] * 4
    assert portfolio.series_version == 0
    assert daily_series._SERIES_GAPS[portfolio.id] == TODAY
    assert portfolio.id not in snapshots._UNFILLABLE


def test_series_gap_blocks_repeated_full_rebuild_same_day(
    service: SnapshotService,
    portfolio: Any,
    history: list[SimpleNamespace],
    market_data: MagicMock,
    today: list[date],
) -> None:
    foreign = SimpleNamespace(id=6, currency_id=2, currency=SimpleNamespace(code="USD"))
    history[:] = [
        _deposit(date(2026, 1, 5), "4000"),
        _operation(
            "buy",
            date(2026, 1, 5),
            2,
            asset_id=foreign.id,
            asset=foreign,
            quantity=D("10"),
            price=D("100"),
            fx_rate=D("4"),
        ),
    ]
    portfolio.series_version = 0
    service.refresh(portfolio)
    market_data.reset_mock()

    assert service.refresh(portfolio) is True

    market_data.backfill_closes.assert_not_called()
    market_data.backfill_fx_history.assert_not_called()
    # Tomorrow the full rebuild is tried again.
    today[0] = date(2026, 1, 10)
    service.refresh(portfolio)
    market_data.backfill_closes.assert_called_once()


def test_writer_fills_weekend_and_holiday_inputs(
    daily_repo: MagicMock,
    operation_repo: MagicMock,
    prices: MagicMock,
    fx_rates: MagicMock,
    market_data: MagicMock,
    portfolio: Any,
) -> None:
    """Closes and rates stored on weekdays only: the series has no gap on the
    weekend, and the range starts on a Saturday."""
    saturday, sunday = date(2026, 1, 3), date(2026, 1, 4)
    usd = SimpleNamespace(id=6, currency_id=2, currency=SimpleNamespace(code="USD"))
    history = [
        _deposit(date(2026, 1, 2), "4000"),
        _operation(
            "buy",
            date(2026, 1, 2),
            2,
            asset_id=usd.id,
            asset=usd,
            quantity=D("10"),
            price=D("100"),
            fx_rate=D("4"),
        ),
    ]
    operation_repo.list_by_portfolio.side_effect = lambda _: list(history)
    friday, monday = date(2026, 1, 2), date(2026, 1, 5)

    def series(asset_id: int, *, from_date: date, to_date: date, **_: Any) -> Any:
        stored = {friday: D("100"), monday: D("101")}
        return SimpleNamespace(
            items=[
                SimpleNamespace(day=day, close=close)
                for day, close in sorted(stored.items())
                if from_date <= day <= to_date
            ]
        )

    prices.series.side_effect = series
    fx_rates.history.return_value = _fx_rows("4", [friday]) + _fx_rows("4.2", [monday])
    writer = DailySeriesWriter(
        daily_repo,
        operation_repo,
        SeriesRowsBuilder(DailySeriesBuilder(), prices, fx_rates),
        market_data,
    )

    result = writer.build(portfolio, history, saturday, monday)

    assert [row.day for row in result] == [saturday, sunday, monday]
    # Friday's close and rate carry over the weekend; Monday has its own.
    assert [row.holdings_value for row in result] == [
        D("4000"),
        D("4000"),
        D("4242"),
    ]


def test_prepare_backfills_fx_before_lock_and_the_series_follow_the_locked_history(
    service: SnapshotService,
    portfolio: Any,
    history: list[SimpleNamespace],
    market_data: MagicMock,
    fx_rates: MagicMock,
    portfolio_repo: MagicMock,
    operation_repo: MagicMock,
    stored: list[PortfolioDaily],
) -> None:
    foreign = SimpleNamespace(id=6, currency_id=2, currency=SimpleNamespace(code="USD"))
    history[:] = [
        _deposit(date(2026, 1, 5), "4000"),
        _operation(
            "buy",
            date(2026, 1, 5),
            2,
            asset_id=foreign.id,
            asset=foreign,
            quantity=D("10"),
            price=D("100"),
            fx_rate=D("4"),
        ),
    ]
    portfolio.series_version = 0
    order: list[str] = []
    market_data.backfill_fx_history.side_effect = lambda *a: order.append("fx")
    portfolio_repo.lock_owned.side_effect = lambda *a: order.append("lock")
    # A write lands after the provider was asked and before the lock is taken: the
    # series follow the history the rows are built from, not the one before.
    late = _deposit(date(2026, 1, 6), "500", operation_id=9)
    reads = {"count": 0}

    def list_history(_: int) -> list[SimpleNamespace]:
        reads["count"] += 1
        return [*history, late] if order.count("lock") else list(history)

    operation_repo.list_by_portfolio.side_effect = list_history

    service.refresh(portfolio)

    assert order == ["fx", "lock"]
    assert [row.net_deposits for row in stored] == [D("4000"), D("4500")] + [
        D("4500")
    ] * 2
    [call] = market_data.backfill_fx_history.call_args_list
    assert call.args[:2] == ("USD", "PLN")
    assert call.args[2:] == (date(2026, 1, 5) - timedelta(days=7), TODAY)


def test_prepare_returns_null_series_when_fx_provider_unavailable(
    daily_repo: MagicMock,
    operation_repo: MagicMock,
    prices: MagicMock,
    fx_rates: MagicMock,
    market_data: MagicMock,
    portfolio: Any,
) -> None:
    usd = SimpleNamespace(id=6, currency_id=2, currency=SimpleNamespace(code="USD"))
    operation_repo.list_by_portfolio.side_effect = lambda _: [
        _deposit(date(2026, 1, 5), "4000"),
        _operation(
            "buy",
            date(2026, 1, 5),
            2,
            asset_id=usd.id,
            asset=usd,
            quantity=D("10"),
            price=D("100"),
            fx_rate=D("4"),
        ),
    ]
    fx_rates.history.return_value = _fx_rows("4", [date(2026, 1, 5)])
    market_data.backfill_fx_history.side_effect = MarketDataUnavailableError
    prices.series.side_effect = _series(_closes)
    writer = DailySeriesWriter(
        daily_repo,
        operation_repo,
        SeriesRowsBuilder(DailySeriesBuilder(), prices, fx_rates),
        market_data,
    )

    ops = operation_repo.list_by_portfolio(1)

    # The stored rate starts after the range does, so the provider is asked.
    unavailable = writer.prepare(portfolio, date(2026, 1, 1), date(2026, 1, 8))
    result = writer.build(
        portfolio, ops, date(2026, 1, 1), date(2026, 1, 8), unavailable=unavailable
    )

    assert unavailable is True
    assert [row.holdings_value for row in result] == [None] * 8
    assert result[-1].net_deposits == D("4000")


def test_store_rows_writes_card_rows_without_series(
    daily_repo: MagicMock,
    operation_repo: MagicMock,
    prices: MagicMock,
    fx_rates: MagicMock,
    market_data: MagicMock,
    stored: list[PortfolioDaily],
) -> None:
    writer = DailySeriesWriter(
        daily_repo,
        operation_repo,
        SeriesRowsBuilder(DailySeriesBuilder(), prices, fx_rates),
        market_data,
    )
    rows = [
        DailyRow(
            day=date(2026, 1, d),
            value=D("1"),
            cash=D("0"),
            inflow=D("0"),
            outflow=D("0"),
            r_day=D("0"),
            twr_index=D("1"),
        )
        for d in (5, 6)
    ]
    series = [
        SeriesRow(date(2026, 1, 5), D("1"), D("2"), D("3"), D("4")),
    ]

    writer.store_rows(1, rows, series)
    writer.store_rows(1, rows, [])

    assert [row.holdings_value for row in stored] == [D("1"), None, None, None]
    assert stored[0].dividend_income == D("4")
    assert stored[1].net_deposits is None
    assert [row.day.day for row in stored] == [5, 6, 5, 6]

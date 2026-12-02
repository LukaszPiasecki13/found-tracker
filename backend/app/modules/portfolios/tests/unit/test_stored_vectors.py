"""`StoredVectors` and `StoredSeriesReader` (ADR-0025): the charts' vectors from
the stored rows - their derivations equal the calculator's, a fresh portfolio never
reaches the calculator or the provider, and a stale one says why."""

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock

import numpy as np
import pytest

from app.modules.assets.exceptions import RateMissingError
from app.modules.portfolios.domain import SERIES_VERSION
from app.modules.portfolios.services import daily_series, snapshots
from app.modules.portfolios.services.stored_rates import stored_rate_vector
from app.modules.portfolios.services.stored_series import StoredSeriesReader
from app.modules.portfolios.services.stored_vectors import (
    STORED_VECTOR_KEYS,
    STORED_VECTORS,
    DayPoint,
    StoredSeriesUnavailable,
    StoredVectors,
)
from app.modules.portfolios.services.vectors import VECTORS, VectorCalculator
from app.modules.portfolios.tests.unit.test_series_builder import (
    END,
    START,
    StoredHistory,
    _builder_rows,
    _calculator,
    _days,
    _history,
)

D = Decimal
TODAY = date(2025, 2, 1)
YESTERDAY = TODAY - timedelta(days=1)
PLN = SimpleNamespace(code="PLN")


def _midnight(day: date) -> datetime:
    return datetime(day.year, day.month, day.day)


def _points_from_rows() -> dict[date, DayPoint]:
    history, store = _history(), StoredHistory()
    return {
        row.day: DayPoint(
            float(row.holdings_value or 0),
            float(row.net_deposits),
            float(row.transaction_cost),
            float(row.dividend_income),
        )
        for row in _builder_rows(history, store)
    }


def _close(actual: np.ndarray, expected: np.ndarray, **tolerance: float) -> None:
    assert actual.tolist() == pytest.approx(
        expected.tolist(), **({"abs": 1e-6, "rel": 1e-9} | tolerance), nan_ok=True
    )


def test_every_stored_key_has_a_calculator_vector_of_the_same_name() -> None:
    assert set(STORED_VECTORS) == set(STORED_VECTOR_KEYS)
    assert set(STORED_VECTOR_KEYS) <= set(VECTORS)


def test_stored_vectors_derived_equal_calculator() -> None:
    stored = StoredVectors(_midnight(START), len(_days()), "PLN", _points_from_rows())
    calculator = _calculator(_history(), StoredHistory())

    for key in STORED_VECTOR_KEYS:
        expected = VECTORS[key](calculator)
        assert isinstance(expected, np.ndarray)
        tolerance = {"rel": 1e-8} if key == "twr_index_vector" else {}
        if key == "xirr_vector":
            tolerance = {"abs": 1e-4}
        _close(STORED_VECTORS[key](stored), expected, **tolerance)
    assert stored.dates() == calculator.dates()
    assert stored.base_currency == "PLN"


def test_days_before_the_first_point_are_zero_and_days_after_the_last_repeat_it() -> (
    None
):
    point = DayPoint(10.0, 100.0, 1.0, 2.0)
    stored = StoredVectors(
        _midnight(date(2025, 1, 1)), 5, "PLN", {date(2025, 1, 3): point}
    )

    assert stored.sum_value().tolist() == [0.0, 0.0, 10.0, 10.0, 10.0]
    assert stored.net_deposits().tolist() == [0.0, 0.0, 100.0, 100.0, 100.0]
    assert stored.free_cash().tolist() == [0.0, 0.0, 101.0, 101.0, 101.0]
    assert stored.profit().tolist() == [0.0, 0.0, 11.0, 11.0, 11.0]


def test_unavailable_reasons_say_whether_a_rebuild_helps() -> None:
    assert StoredSeriesUnavailable("stale_rows").repairable is True
    for reason in ("series_gap", "unfillable", "missing_rate", "account_rate_missing"):
        assert StoredSeriesUnavailable(reason).repairable is False


# --- the reader ---


def _row(day: date, holdings: str = "100") -> SimpleNamespace:
    return SimpleNamespace(
        day=day,
        holdings_value=D(holdings),
        net_deposits=D("1000"),
        transaction_cost=D("10"),
        dividend_income=D("0"),
    )


def _operation(day: date, **values: object) -> SimpleNamespace:
    fields: dict[str, object] = {
        "operation_type": "deposit",
        "operation_date": datetime(day.year, day.month, day.day, 12, tzinfo=UTC),
        "asset_id": None,
        "asset": None,
        "quantity": D("0"),
        "price": D("0"),
        "amount": D("1000"),
        "fee": D("0"),
        "fx_rate": D("1"),
        "ratio": None,
        "id": 1,
    }
    fields.update(values)
    return SimpleNamespace(**fields)


def _portfolio(**values: object) -> SimpleNamespace:
    fields = {
        "id": 1,
        "series_version": SERIES_VERSION,
        "dirty_from": None,
        "base_currency": PLN,
    }
    fields.update(values)
    return SimpleNamespace(**fields)


@pytest.fixture(autouse=True)
def _forget_gaps() -> None:
    snapshots._UNFILLABLE.clear()
    daily_series._SERIES_GAPS.clear()


class Fixture:
    def __init__(self) -> None:
        self.daily = MagicMock()
        self.operations = MagicMock()
        self.prices = MagicMock()
        self.fx = MagicMock()
        self.changes = MagicMock()
        self.changes.has_pending.return_value = False
        self.rows = [_row(date(2025, 1, 30)), _row(date(2025, 1, 31))]
        self.history = [_operation(date(2025, 1, 30))]
        self.daily.last_rows.side_effect = lambda ids: {1: self.rows[-1]}
        self.daily.list_range.side_effect = lambda ids, first, last: {
            1: [r for r in self.rows if first <= r.day <= last]
        }
        self.operations.list_by_portfolios.side_effect = lambda ids: {1: self.history}
        self.prices.latest_quotes.return_value = {}
        self.reader = StoredSeriesReader(
            self.daily,
            self.operations,
            self.prices,
            self.fx,
            self.changes,
            today=lambda: TODAY,
        )

    def read(self, portfolio: SimpleNamespace, start: date, end: date) -> StoredVectors:
        found = self.reader.read([portfolio], _midnight(start), _midnight(end))  # type: ignore[list-item]
        return found[portfolio.id]


@pytest.fixture
def fixture() -> Fixture:
    return Fixture()


def test_reader_fresh_rows_without_calculator_or_provider(
    fixture: Fixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    def boom(*args: object, **kwargs: object) -> None:
        raise AssertionError("the calculator must not be built")

    monkeypatch.setattr(VectorCalculator, "__init__", boom)

    vectors = fixture.read(_portfolio(), date(2025, 1, 29), date(2025, 1, 31))

    assert vectors.sum_value().tolist() == [0.0, 100.0, 100.0]
    assert vectors.net_deposits().tolist() == [0.0, 1000.0, 1000.0]
    fixture.prices.latest_quotes.assert_not_called()  # no foreign day needed
    fixture.fx.get_rate.assert_not_called()


def test_reader_dirty_from_today_is_fresh(fixture: Fixture) -> None:
    portfolio = _portfolio(dirty_from=TODAY)

    vectors = fixture.read(portfolio, date(2025, 1, 30), date(2025, 1, 31))

    assert vectors.length == 2


def test_reader_a_portfolio_that_starts_today_is_fresh(fixture: Fixture) -> None:
    fixture.rows.clear()
    fixture.daily.last_rows.side_effect = lambda ids: {}
    fixture.history[:] = [_operation(TODAY)]

    vectors = fixture.read(_portfolio(), date(2025, 1, 30), TODAY)

    assert vectors.net_deposits().tolist() == [0.0, 0.0, 1000.0]


def test_reader_today_point_from_latest_quotes(fixture: Fixture) -> None:
    asset = SimpleNamespace(
        id=5, currency_id=1, currency=SimpleNamespace(code="PLN"), ticker="AAA"
    )
    fixture.history[:] = [
        _operation(date(2025, 1, 30)),
        _operation(
            date(2025, 1, 30),
            operation_type="buy",
            asset_id=5,
            asset=asset,
            quantity=D("2"),
            price=D("50"),
            amount=None,
        ),
    ]
    # An old quote still counts: the provider is not asked.
    fixture.prices.latest_quotes.return_value = {
        5: SimpleNamespace(close=D("60"), stale=True)
    }

    vectors = fixture.read(_portfolio(base_currency_id=1), date(2025, 1, 31), TODAY)

    assert vectors.sum_value().tolist() == [100.0, 120.0]
    assert vectors.net_deposits().tolist()[-1] == 1000.0


def test_reader_today_point_converts_a_foreign_asset_at_the_latest_rate(
    fixture: Fixture,
) -> None:
    asset = SimpleNamespace(
        id=5, currency_id=2, currency=SimpleNamespace(code="USD"), ticker="UUU"
    )
    fixture.history[:] = [
        _operation(
            date(2025, 1, 30),
            operation_type="buy",
            asset_id=5,
            asset=asset,
            quantity=D("2"),
            price=D("50"),
            amount=None,
            fx_rate=D("4"),
        ),
    ]
    fixture.prices.latest_quotes.return_value = {5: SimpleNamespace(close=D("60"))}
    fixture.fx.get_rate.return_value = SimpleNamespace(rate=D("4.5"))

    vectors = fixture.read(_portfolio(base_currency_id=1), TODAY, TODAY)

    assert vectors.sum_value().tolist() == [540.0]
    fixture.fx.get_rate.assert_called_once_with("USD", "PLN", TODAY)


def test_reader_today_point_without_a_quote_or_rate_is_unavailable(
    fixture: Fixture,
) -> None:
    asset = SimpleNamespace(
        id=5, currency_id=1, currency=SimpleNamespace(code="PLN"), ticker="AAA"
    )
    fixture.history[:] = [
        _operation(
            date(2025, 1, 30),
            operation_type="buy",
            asset_id=5,
            asset=asset,
            quantity=D("2"),
            price=D("50"),
            amount=None,
        ),
    ]
    portfolio = _portfolio(base_currency_id=1)

    with pytest.raises(StoredSeriesUnavailable) as no_quote:
        fixture.read(portfolio, TODAY, TODAY)
    assert no_quote.value.reason == "missing_quote"

    foreign = SimpleNamespace(
        id=6, currency_id=2, currency=SimpleNamespace(code="USD"), ticker="UUU"
    )
    fixture.history.append(
        _operation(
            date(2025, 1, 30),
            operation_type="buy",
            asset_id=6,
            asset=foreign,
            quantity=D("1"),
            price=D("5"),
            amount=None,
        )
    )
    fixture.prices.latest_quotes.return_value = {
        5: SimpleNamespace(close=D("60")),
        6: SimpleNamespace(close=D("6")),
    }
    fixture.fx.get_rate.side_effect = RateMissingError
    with pytest.raises(StoredSeriesUnavailable) as no_rate:
        fixture.read(portfolio, TODAY, TODAY)
    assert no_rate.value.reason == "missing_rate"


@pytest.mark.parametrize(
    ("setup", "reason"),
    [
        ("dirty", "stale_rows"),
        ("old_version", "stale_rows"),
        ("late_rows", "stale_rows"),
        ("pending", "stale_rows"),
        ("gap_today", "series_gap"),
        ("unfillable_today", "unfillable"),
        ("null_series", "series_gap"),
    ],
)
def test_reader_reason_decides_rebuild_planning(
    fixture: Fixture, setup: str, reason: str
) -> None:
    portfolio = _portfolio()
    match setup:
        case "dirty":
            portfolio.dirty_from = date(2025, 1, 30)
        case "old_version":
            portfolio.series_version = 0
        case "late_rows":
            fixture.rows.pop()
            fixture.daily.last_rows.side_effect = lambda ids: {1: fixture.rows[-1]}
        case "pending":
            fixture.changes.has_pending.return_value = True
        case "gap_today":
            portfolio.series_version = 0
            daily_series._SERIES_GAPS[1] = TODAY
        case "unfillable_today":
            fixture.rows.pop()
            fixture.daily.last_rows.side_effect = lambda ids: {1: fixture.rows[-1]}
            snapshots._UNFILLABLE[1] = TODAY
        case "null_series":
            fixture.rows[0].holdings_value = None

    with pytest.raises(StoredSeriesUnavailable) as raised:
        fixture.read(portfolio, date(2025, 1, 30), date(2025, 1, 31))

    assert raised.value.reason == reason
    assert raised.value.repairable is (reason == "stale_rows")


def test_reader_one_stale_portfolio_among_fresh_ones_asks_for_a_rebuild(
    fixture: Fixture,
) -> None:
    fixture.operations.list_by_portfolios.side_effect = lambda ids: {
        1: fixture.history,
        2: fixture.history,
    }
    fixture.daily.last_rows.side_effect = lambda ids: {1: fixture.rows[-1]}
    fixture.daily.list_range.side_effect = lambda ids, first, last: {1: [], 2: []}
    gap = _portfolio(id=1, series_version=0)
    daily_series._SERIES_GAPS[1] = TODAY
    stale = _portfolio(id=2, dirty_from=date(2025, 1, 30))

    with pytest.raises(StoredSeriesUnavailable) as raised:
        fixture.reader.read(
            [gap, stale],  # type: ignore[list-item]
            _midnight(date(2025, 1, 30)),
            _midnight(date(2025, 1, 31)),
        )

    assert raised.value.repairable


def test_reader_skips_portfolios_without_operations(fixture: Fixture) -> None:
    fixture.history.clear()

    found = fixture.reader.read(
        [_portfolio()],  # type: ignore[list-item]
        _midnight(date(2025, 1, 30)),
        _midnight(date(2025, 1, 31)),
    )

    assert found == {}


# --- stored rates ---


def _fx_rows(rates: dict[date, str]) -> list[SimpleNamespace]:
    return [
        SimpleNamespace(rate_date=day, rate=D(rate), source="nbp", is_synthetic=False)
        for day, rate in rates.items()
    ]


def test_stored_rate_vector_fills_gaps_like_the_calculator() -> None:
    fx = MagicMock()
    fx.history.return_value = _fx_rows({date(2025, 1, 2): "4", date(2025, 1, 6): "4.2"})

    vector = stored_rate_vector(fx, "USD", "PLN", _midnight(date(2025, 1, 4)), 4)

    # The Saturday takes Thursday's rate; Monday has its own.
    assert vector.tolist() == [4.0, 4.0, 4.2, 4.2]


def test_stored_rate_vector_same_currency_needs_no_lookup() -> None:
    fx = MagicMock()

    vector = stored_rate_vector(fx, "PLN", "PLN", _midnight(START), 3)

    assert vector.tolist() == [1.0, 1.0, 1.0]
    fx.history.assert_not_called()


def test_stored_rate_vector_without_any_rate_is_unavailable() -> None:
    fx = MagicMock()
    fx.history.return_value = []

    with pytest.raises(StoredSeriesUnavailable) as raised:
        stored_rate_vector(fx, "USD", "PLN", _midnight(START), 3)

    assert raised.value.reason == "account_rate_missing"


def test_stored_rate_vector_equals_the_calculator_rate_vector() -> None:
    store = StoredHistory()
    calculator = _calculator(_history(), store)
    expected = calculator.rate_vector("USD")

    vector = stored_rate_vector(store, "USD", "PLN", _midnight(START), len(_days()))  # type: ignore[arg-type]

    _close(vector, expected)
    assert END in _days()


def test_stored_rate_vector_needs_observed_rates_not_just_todays_synthetic_one() -> (
    None
):
    fx = MagicMock()
    fx.history.return_value = [
        SimpleNamespace(
            rate_date=date(2025, 1, 6),
            rate=D("4"),
            source="nbp",
            is_synthetic=True,
        )
    ]

    with pytest.raises(StoredSeriesUnavailable) as raised:
        stored_rate_vector(fx, "USD", "PLN", _midnight(date(2025, 1, 2)), 5)

    assert raised.value.reason == "account_rate_missing"


def test_days_after_today_hold_the_market_still_but_count_later_operations(
    fixture: Fixture,
) -> None:
    fixture.history.append(
        _operation(TODAY + timedelta(days=2), operation_type="deposit", amount=D("500"))
    )

    vectors = fixture.read(_portfolio(), TODAY, TODAY + timedelta(days=3))

    # Today and tomorrow stand still; the deposit dated the day after tomorrow counts
    # from its own day, as the calculator counts it.
    assert vectors.net_deposits().tolist() == [1000.0, 1000.0, 1500.0, 1500.0]

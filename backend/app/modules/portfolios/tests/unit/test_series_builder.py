"""`DailySeriesBuilder` - the stored chart series, checked against the vectors the
charts are computed from today (ADR-0025)."""

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from app.modules.portfolios.domain import (
    DailySeriesBuilder,
    DatedOperation,
    MissingSeriesInputError,
    OperationInput,
    OperationType,
    SeriesRow,
)
from app.modules.portfolios.services.vectors import VectorCalculator

D = Decimal
START = date(2025, 1, 1)
END = date(2025, 1, 14)
PLN_ASSET = 1
USD_ASSET = 2
BOND = 3


def _days() -> list[date]:
    return [START + timedelta(days=offset) for offset in range((END - START).days + 1)]


def _op(
    operation_type: OperationType,
    day: date,
    *,
    asset_id: int | None = None,
    quantity: str = "0",
    price: str = "0",
    amount: str | None = None,
    fee: str = "0",
    fx_rate: str = "1",
    ratio: str | None = None,
) -> SimpleNamespace:
    return SimpleNamespace(
        id=None,
        operation_type=operation_type.value,
        operation_date=datetime(day.year, day.month, day.day, 12, tzinfo=UTC),
        asset_id=asset_id,
        quantity=D(quantity),
        price=D(price),
        amount=D(amount) if amount is not None else None,
        fee=D(fee),
        fx_rate=D(fx_rate),
        ratio=D(ratio) if ratio is not None else None,
    )


def _history() -> list[SimpleNamespace]:
    """One operation of each of the nine types, some before the range."""
    d = lambda n: date(2025, 1, n)  # noqa: E731
    return [
        _op(OperationType.DEPOSIT, date(2024, 12, 20), amount="5000", fee="1.5"),
        _op(
            OperationType.BUY,
            date(2024, 12, 28),
            asset_id=PLN_ASSET,
            quantity="10",
            price="20",
            fee="2",
        ),
        _op(
            OperationType.BUY,
            d(2),
            asset_id=USD_ASSET,
            quantity="3",
            price="100",
            fee="1",
            fx_rate="4.05",
        ),
        _op(OperationType.SPLIT, d(3), asset_id=PLN_ASSET, ratio="2", fee="0.25"),
        _op(
            OperationType.DIVIDEND,
            d(4),
            asset_id=USD_ASSET,
            amount="6",
            fee="0.5",
            fx_rate="4.1",
        ),
        _op(
            OperationType.SELL,
            d(6),
            asset_id=PLN_ASSET,
            quantity="5",
            price="11",
            fee="1",
            fx_rate="1",
        ),
        _op(OperationType.INTEREST, d(7), amount="12", fee="2"),
        _op(OperationType.FEE, d(8), amount="9", fee="1"),
        _op(
            OperationType.BOND_INTEREST,
            d(9),
            asset_id=BOND,
            amount="40",
            fee="3",
        ),
        _op(OperationType.WITHDRAWAL, d(10), amount="300", fee="1"),
        _op(
            OperationType.BUY,
            d(11),
            asset_id=BOND,
            quantity="2",
            price="1000",
            fee="0",
        ),
    ]


def _closes() -> dict[int, dict[date, Decimal]]:
    days = _days() + [date(2024, 12, 20) + timedelta(days=n) for n in range(12)]
    return {
        PLN_ASSET: {day: D("20") + D(day.toordinal() % 5) / 2 for day in days},
        USD_ASSET: {day: D("100") + D(day.toordinal() % 7) for day in days},
        BOND: {day: D("1000") + D(day.toordinal() % 3) for day in days},
    }


def _rates() -> dict[date, Decimal]:
    return {
        day: D("4") + D(day.toordinal() % 11) / 20
        for day in _days() + [date(2024, 12, 20) + timedelta(days=n) for n in range(12)]
    }


class StoredHistory:
    """The stored closes and rates the calculator reads (a fake of the `assets`
    services); every day has a value, so nothing is filled or fetched."""

    def __init__(self) -> None:
        self.closes = _closes()
        self.rates = _rates()
        self.tickers = {PLN_ASSET: "AAA", USD_ASSET: "UUU", BOND: "BND"}

    def series(
        self, asset_id: int, *, from_date: date, to_date: date, **_: object
    ) -> SimpleNamespace:
        items = [
            SimpleNamespace(day=day, close=close, is_synthetic=False)
            for day, close in sorted(self.closes[asset_id].items())
            if from_date <= day <= to_date
        ]
        return SimpleNamespace(items=items)

    def find_close(self, asset_id: int, as_of: date) -> SimpleNamespace:
        return SimpleNamespace(close=self.closes[asset_id][as_of], stale=False)

    def history(
        self,
        from_code: str,
        to_code: str,
        *,
        from_date: date,
        to_date: date,
        **_: object,
    ) -> list[SimpleNamespace]:
        return [
            SimpleNamespace(
                rate_date=day, rate=rate, source="yahoo", is_synthetic=False
            )
            for day, rate in sorted(self.rates.items())
            if from_date <= day <= to_date
        ]

    def get_rate(self, from_code: str, to_code: str, as_of: date) -> SimpleNamespace:
        return SimpleNamespace(rate=self.rates[as_of], stale=False)


def _recorded(history: list[SimpleNamespace]) -> list[SimpleNamespace]:
    """The operations as the calculator reads them: with their asset and portfolio."""
    assets = {
        PLN_ASSET: ("AAA", "PLN", "Stock"),
        USD_ASSET: ("UUU", "USD", "Stock"),
        BOND: ("BND", "PLN", "Bond"),
    }
    recorded = []
    for operation in history:
        asset = None
        if operation.asset_id is not None:
            ticker, currency, asset_class = assets[operation.asset_id]
            asset = SimpleNamespace(
                id=operation.asset_id,
                ticker=ticker,
                currency=SimpleNamespace(code=currency),
                asset_class=SimpleNamespace(name=asset_class),
            )
        recorded.append(
            SimpleNamespace(
                **vars(operation),
                asset=asset,
                portfolio=SimpleNamespace(base_currency=SimpleNamespace(code="PLN")),
            )
        )
    return recorded


def _dated(history: list[SimpleNamespace]) -> list[DatedOperation]:
    return [
        DatedOperation(
            operation.operation_date.date(), OperationInput.from_operation(operation)
        )
        for operation in history
    ]


def _builder_rows(
    history: list[SimpleNamespace], store: StoredHistory
) -> list[SeriesRow]:
    return DailySeriesBuilder().build(
        _dated(history),
        store.closes,
        {USD_ASSET: store.rates},
        start=START,
        end=END,
        foreign={USD_ASSET},
    )


def _calculator(
    history: list[SimpleNamespace], store: StoredHistory
) -> VectorCalculator:
    fx = MagicMock(wraps=store)
    market = MagicMock()
    return VectorCalculator(
        _recorded(history),
        datetime(START.year, START.month, START.day),
        datetime(END.year, END.month, END.day),
        market,
        store,  # type: ignore[arg-type]
        fx,
    )


def _close(actual: list[float], expected: list[float]) -> None:
    assert actual == pytest.approx(expected, abs=1e-6, rel=1e-9)


def test_series_matches_vector_for_all_nine_operation_types() -> None:
    history, store = _history(), StoredHistory()
    rows = _builder_rows(history, store)
    calculator = _calculator(history, store)

    assert [row.day for row in rows] == _days()
    _close([float(r.net_deposits) for r in rows], calculator.net_deposits().tolist())
    _close(
        [float(r.transaction_cost) for r in rows],
        calculator.transaction_cost().tolist(),
    )
    _close(
        [float(r.dividend_income) for r in rows],
        calculator.dividend_income().tolist(),
    )
    holdings = [r.holdings_value for r in rows]
    assert None not in holdings
    _close(
        [float(v) for v in holdings if v is not None], calculator.sum_value().tolist()
    )


def test_all_nine_operation_types_are_covered() -> None:
    covered = {operation.operation_type for operation in _history()}
    assert covered == {member.value for member in OperationType}


def test_fee_of_cash_split_and_bond_coupon_counts_only_as_cost() -> None:
    rows = DailySeriesBuilder().build(
        _dated(
            [
                _op(OperationType.DEPOSIT, START, amount="100", fee="1"),
                _op(
                    OperationType.BOND_INTEREST,
                    START,
                    asset_id=BOND,
                    amount="9",
                    fee="2",
                ),
            ]
        ),
        {},
        {},
        start=START,
        end=START,
    )
    assert rows == [
        SeriesRow(
            day=START,
            holdings_value=D(0),
            net_deposits=D(100),
            transaction_cost=D(3),
            dividend_income=D(0),
        )
    ]


def test_range_before_the_first_operation_is_zero() -> None:
    rows = DailySeriesBuilder().build(
        _dated([_op(OperationType.DEPOSIT, date(2025, 1, 3), amount="50")]),
        {},
        {},
        start=START,
        end=date(2025, 1, 4),
    )
    assert [r.net_deposits for r in rows] == [D(0), D(0), D(50), D(50)]
    assert all(r.holdings_value == D(0) for r in rows)


def test_no_operations_gives_no_rows() -> None:
    assert DailySeriesBuilder().build([], {}, {}, start=START, end=END) == []


def test_holdings_are_null_only_on_the_day_a_close_is_missing() -> None:
    store = StoredHistory()
    del store.closes[PLN_ASSET][date(2025, 1, 5)]
    rows = _builder_rows(_history(), store)
    nulls = [r.day for r in rows if r.holdings_value is None]
    assert nulls == [date(2025, 1, 5)]
    other = next(r for r in rows if r.day == date(2025, 1, 5))
    assert other.net_deposits > 0  # the running totals stay known


def test_holdings_are_null_when_a_foreign_rate_is_missing() -> None:
    store = StoredHistory()
    del store.rates[date(2025, 1, 8)]
    rows = _builder_rows(_history(), store)
    assert [r.day for r in rows if r.holdings_value is None] == [date(2025, 1, 8)]


def test_asset_without_any_close_is_null_from_its_first_held_day() -> None:
    store = StoredHistory()
    store.closes[BOND] = {}
    rows = _builder_rows(_history(), store)
    nulls = [r.day for r in rows if r.holdings_value is None]
    assert nulls == [d for d in _days() if d >= date(2025, 1, 11)]


def test_missing_input_error_names_the_asset_and_day() -> None:
    error = MissingSeriesInputError(7, date(2025, 1, 2), "close")
    assert error.code == "SERIES_INPUT_MISSING"
    assert "7" in str(error)

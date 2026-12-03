"""The opening balance: a ledger state folded into one deposit and one buy per
open lot, and the instant a portfolio's start date draws."""

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from app.modules.portfolios.domain import (
    LedgerState,
    OperationInput,
    OperationType,
    PortfolioLedger,
    opening_balance,
    precedes_start,
    start_boundary,
)

D = Decimal
LEDGER = PortfolioLedger()


def _buy(asset_id: int, quantity: str, price: str, fx: str = "1") -> OperationInput:
    return OperationInput(
        operation_type=OperationType.BUY,
        asset_id=asset_id,
        quantity=D(quantity),
        price=D(price),
        fx_rate=D(fx),
    )


def _deposit(amount: str) -> OperationInput:
    return OperationInput(operation_type=OperationType.DEPOSIT, amount=D(amount))


def _sell(asset_id: int, quantity: str, price: str, fx: str = "1") -> OperationInput:
    return OperationInput(
        operation_type=OperationType.SELL,
        asset_id=asset_id,
        quantity=D(quantity),
        price=D(price),
        fx_rate=D(fx),
    )


def _source_state() -> LedgerState:
    return LEDGER.rebuild(
        [
            _deposit("10000"),
            _buy(1, "10", "100", "4.0"),
            _buy(1, "5", "110", "4.2"),
            _buy(2, "20", "50"),
            _sell(1, "4", "120", "4.1"),
        ]
    )


def _replayed(state: LedgerState) -> LedgerState:
    opening = opening_balance(state)
    operations = [_deposit(str(opening.deposit))]
    operations += [
        _buy(buy.asset_id, str(buy.quantity), str(buy.price), str(buy.fx_rate))
        for buy in opening.buys
    ]
    return LEDGER.rebuild(operations)


def test_opening_replays_to_the_same_state() -> None:
    source = _source_state()

    replayed = _replayed(source)

    assert abs(replayed.cash_balance - source.cash_balance) <= D("0.005")
    for position in source.positions:
        again = replayed.position(position.asset_id)
        assert again is not None
        assert again.quantity == position.quantity
        assert again.cost_basis == position.cost_basis
        assert again.cost_basis_in_portfolio == position.cost_basis_in_portfolio


def test_opening_has_one_buy_per_lot_in_fifo_order() -> None:
    state = LEDGER.rebuild(
        [
            _deposit("100000"),
            _buy(1, "10", "100", "4.0"),
            _buy(1, "5", "110", "4.2"),
            _buy(1, "2", "120", "4.5"),
            _buy(2, "1", "10"),
        ]
    )

    opening = opening_balance(state)

    first_asset = [b for b in opening.buys if b.asset_id == 1]
    assert [b.lot_number for b in first_asset] == [1, 2, 3]
    assert [b.quantity for b in first_asset] == [D("10"), D("5"), D("2")]
    assert [b.fx_rate for b in first_asset] == [D("4.0"), D("4.2"), D("4.5")]
    assert [b.lot_number for b in opening.buys if b.asset_id == 2] == [1]


def test_a_partly_sold_lot_opens_with_what_is_left() -> None:
    opening = opening_balance(_source_state())

    quantities = [b.quantity for b in opening.buys if b.asset_id == 1]

    assert quantities == [D("6"), D("5")]


def test_the_price_is_quantized_to_the_column_scale() -> None:
    state = LEDGER.rebuild([_deposit("1000"), _buy(1, "3", "10.123456789")])

    opening = opening_balance(state)

    assert opening.buys[0].price == D("10.123456789")
    assert opening.buys[0].price.as_tuple().exponent == -9


def test_the_deposit_is_in_whole_cents() -> None:
    state = LEDGER.rebuild([_deposit("1000.555"), _buy(1, "3", "10.123456789")])

    opening = opening_balance(state)

    assert opening.deposit == opening.deposit.quantize(D("0.01"))


def test_the_deposit_covers_cash_and_the_cost_of_the_buys() -> None:
    opening = opening_balance(_source_state())

    cost = sum((b.quantity * b.price * b.fx_rate for b in opening.buys), D("0"))

    assert abs(opening.deposit - (_source_state().cash_balance + cost)) <= D("0.005")


def test_empty_state_has_no_opening() -> None:
    opening = opening_balance(LedgerState())

    assert opening.deposit == D("0")
    assert opening.buys == ()


def test_negative_cash_without_positions_has_no_opening() -> None:
    opening = opening_balance(LedgerState(cash_balance=D("-5")))

    assert opening.deposit == D("0")
    assert opening.buys == ()


def test_cash_without_positions_is_only_a_deposit() -> None:
    opening = opening_balance(LEDGER.rebuild([_deposit("250.50")]))

    assert opening.deposit == D("250.50")
    assert opening.buys == ()


def test_start_boundary_handles_dst() -> None:
    assert start_boundary(date(2024, 1, 4)) == datetime(2024, 1, 3, 23, tzinfo=UTC)
    assert start_boundary(date(2024, 7, 4)) == datetime(2024, 7, 3, 22, tzinfo=UTC)
    # Spring forward (2024-03-31): midnight is still CET, the day before is CET too.
    assert start_boundary(date(2024, 3, 31)) == datetime(2024, 3, 30, 23, tzinfo=UTC)
    assert start_boundary(date(2024, 4, 1)) == datetime(2024, 3, 31, 22, tzinfo=UTC)
    # Fall back (2024-10-27).
    assert start_boundary(date(2024, 10, 27)) == datetime(2024, 10, 26, 22, tzinfo=UTC)
    assert start_boundary(date(2024, 10, 28)) == datetime(2024, 10, 27, 23, tzinfo=UTC)


def test_the_boundary_instant_is_not_before_the_start() -> None:
    start = date(2024, 1, 4)
    boundary = start_boundary(start)

    assert not precedes_start(boundary, start)
    assert precedes_start(boundary - timedelta(seconds=1), start)
    assert not precedes_start(boundary + timedelta(seconds=1), start)


def test_a_naive_moment_is_read_as_utc() -> None:
    start = date(2024, 1, 4)

    assert precedes_start(datetime(2024, 1, 3, 22, 59, 59), start)
    assert not precedes_start(datetime(2024, 1, 3, 23, 0, 0), start)

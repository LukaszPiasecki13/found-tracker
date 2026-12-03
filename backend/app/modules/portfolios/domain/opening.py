"""The opening balance of a portfolio that starts on a given date.

Level 2 of the domain (DOM-9). A portfolio with a start date holds no history
before it; what the history left behind (cash and open positions) is booked as
one deposit and one buy per open FIFO lot, dated at the start boundary. Values
are rounded to what the columns store (cents for amounts, nine places for
prices, quantities and rates), so a preview shows what a commit writes.
"""

from dataclasses import dataclass
from datetime import UTC, date, datetime, time
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

from app.modules.portfolios.domain.ledger import LedgerState

_ZERO = Decimal("0")
_CENT = Decimal("0.01")
_NINE_PLACES = Decimal("0.000000001")
_WARSAW = ZoneInfo("Europe/Warsaw")


def start_boundary(start_date: date) -> datetime:
    """The instant a start date begins: midnight in Europe/Warsaw, in UTC."""
    return datetime.combine(start_date, time.min, tzinfo=_WARSAW).astimezone(UTC)


def precedes_start(moment: datetime, start_date: date) -> bool:
    """Whether `moment` falls before the start date; a naive moment is UTC."""
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=UTC)
    return moment < start_boundary(start_date)


@dataclass(frozen=True, slots=True)
class OpeningBuy:
    """One open lot as a buy: `lot_number` counts the asset's lots from 1."""

    asset_id: int
    lot_number: int
    quantity: Decimal
    price: Decimal
    fx_rate: Decimal


@dataclass(frozen=True, slots=True)
class OpeningBalance:
    """The cash to deposit (in whole cents) and the buys of the open lots;
    a zero deposit means there is no cash to open with."""

    deposit: Decimal
    buys: tuple[OpeningBuy, ...]


def _places(value: Decimal) -> Decimal:
    return value.quantize(_NINE_PLACES, rounding=ROUND_HALF_UP)


def opening_balance(state: LedgerState) -> OpeningBalance:
    """The deposit and the buys that rebuild `state`'s cash and open positions.

    The deposit is the cash plus the cost of the (already rounded) buys, so
    replaying them leaves the cash within half a cent of the source."""
    buys: list[OpeningBuy] = []
    cost = _ZERO
    for position in state.positions:
        number = 0
        for lot in position.lots:
            if lot.quantity_remaining <= _ZERO:
                continue
            number += 1
            buy = OpeningBuy(
                asset_id=position.asset_id,
                lot_number=number,
                quantity=_places(lot.quantity_remaining),
                price=_places(lot.unit_cost),
                fx_rate=_places(lot.fx_rate),
            )
            buys.append(buy)
            cost += buy.quantity * buy.price * buy.fx_rate
    deposit = (state.cash_balance + cost).quantize(_CENT, rounding=ROUND_HALF_UP)
    return OpeningBalance(
        deposit=max(deposit, _ZERO),
        buys=tuple(buys),
    )

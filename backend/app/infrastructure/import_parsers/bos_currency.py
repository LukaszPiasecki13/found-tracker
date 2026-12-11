"""Foreign-currency cash of a DM BOŚ account, valued in PLN.

The portfolio keeps one cash balance in PLN, while a BOŚ account holds PLN, EUR,
USD, ... and moves between them with explicit conversions. Booking every foreign
amount at "the latest PLN rate of the file" makes that balance drift away from the
account: euros bought at 4.28 and turned into dollars are not worth the 3.61 of the
last PLN/USD conversion, and the difference would appear as cash that is not there.

So each foreign currency is a pool of (units, PLN paid for them), built from the
conversions of the file itself:

- a conversion PLN -> X adds its units at the PLN actually paid;
- a conversion X -> Y moves the PLN cost of the units it spends to Y;
- spending X (a purchase, a fee) takes units out at the pool's average cost;
- income in X (a sale, a dividend) adds units at the day's rate of the file;
- a conversion X -> PLN takes units out at cost; what it brought above or below
  that cost is the exchange result.

The PLN balance of the ledger is then the PLN the account holds plus what its
foreign cash cost. Pure functions on parsed values: no CSV, no `ParsedRow`.
"""

from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal

BASE_CURRENCY = "PLN"
_ZERO = Decimal("0")
_GROSZ = Decimal("0.01")


@dataclass(frozen=True, slots=True)
class Conversion:
    """One currency exchange: `amount_out` of `currency_out` became `amount_in` of
    `currency_in` (both positive). `row_out` / `row_in` are the indices of its two
    rows in the file; the earlier one orders it among the day's operations."""

    row_out: int
    row_in: int
    day: datetime
    currency_out: str
    amount_out: Decimal
    currency_in: str
    amount_in: Decimal


@dataclass(frozen=True, slots=True)
class ForeignRow:
    """A row in a foreign currency; `amount` is signed as in the file."""

    index: int
    day: datetime
    currency: str
    amount: Decimal


@dataclass(frozen=True, slots=True)
class ExchangeResult:
    """What a conversion into PLN brought above (positive) or below (negative) the
    PLN cost of the units it spent, booked at the row of its PLN leg."""

    row_index: int
    day: datetime
    currency: str
    amount: Decimal


@dataclass(slots=True)
class ForeignCash:
    """The PLN value of the foreign rows: `pln_amounts` by row index (signed like
    the file), the rows no rate could value, and the results of conversions into
    PLN."""

    pln_amounts: dict[int, Decimal] = field(default_factory=dict)
    unvalued: set[int] = field(default_factory=set)
    exchange_results: list[ExchangeResult] = field(default_factory=list)


@dataclass(slots=True)
class _Pool:
    units: Decimal = _ZERO
    cost: Decimal = _ZERO

    @property
    def average(self) -> Decimal | None:
        return self.cost / self.units if self.units > _ZERO else None


def _grosz(value: Decimal) -> Decimal:
    return value.quantize(_GROSZ, rounding=ROUND_HALF_UP)


class _Cents:
    """Books amounts in grosze by rounding the running total, not each amount: what
    was booked so far is always the exact total rounded. Rounding every amount on
    its own lets a grosz per row add up, and the ledger refuses a fee that the
    cash it holds is a grosz short of."""

    def __init__(self) -> None:
        self._exact = _ZERO
        self._booked = _ZERO

    def book(self, amount: Decimal) -> Decimal:
        self._exact += amount
        cents = _grosz(self._exact) - self._booked
        self._booked += cents
        return cents


def _spot_rates(
    conversions: Iterable[Conversion],
) -> dict[str, list[tuple[datetime, Decimal]]]:
    """Per currency, (day, PLN per unit) in date order from the conversions that
    involve PLN - the file's own market rate."""
    rates: dict[str, list[tuple[datetime, Decimal]]] = defaultdict(list)
    for conversion in conversions:
        if conversion.currency_out == BASE_CURRENCY:
            rate = conversion.amount_out / conversion.amount_in
            rates[conversion.currency_in].append((conversion.day, rate))
        elif conversion.currency_in == BASE_CURRENCY:
            rate = conversion.amount_in / conversion.amount_out
            rates[conversion.currency_out].append((conversion.day, rate))
    for entries in rates.values():
        entries.sort(key=lambda entry: entry[0])
    return rates


class _Pools:
    def __init__(self, conversions: Sequence[Conversion]) -> None:
        self._pools: dict[str, _Pool] = defaultdict(_Pool)
        self._spot = _spot_rates(conversions)

    def _rate(self, currency: str, day: datetime) -> Decimal | None:
        """PLN per unit on `day`: the file's latest conversion on or before it, else
        its first one after it, else what the pool holds the currency at."""
        entries = self._spot.get(currency)
        if entries:
            earlier = [rate for when, rate in entries if when <= day]
            return earlier[-1] if earlier else entries[0][1]
        return self._pools[currency].average

    def add(self, currency: str, units: Decimal, cost: Decimal) -> None:
        pool = self._pools[currency]
        pool.units += units
        pool.cost += cost

    def earn(self, currency: str, units: Decimal, day: datetime) -> Decimal | None:
        """Income of `units`: their PLN value at the day's rate, `None` when no
        rate is known."""
        rate = self._rate(currency, day)
        if rate is None:
            return None
        value = units * rate
        self.add(currency, units, value)
        return value

    def spend(self, currency: str, units: Decimal, day: datetime) -> Decimal | None:
        """The PLN cost of `units` taken out of the pool: at its average, and what
        the pool lacks at the day's rate. `None` when that rate is unknown."""
        pool = self._pools[currency]
        taken = min(pool.units, units)
        from_pool = pool.cost * taken / pool.units if taken > _ZERO else _ZERO
        missing = units - taken
        extra = _ZERO
        if missing > _ZERO:
            rate = self._rate(currency, day)
            if rate is None:
                return None
            extra = missing * rate
        pool.units -= taken
        pool.cost = _ZERO if pool.units == _ZERO else pool.cost - from_pool
        return from_pool + extra


def value_foreign_cash(
    conversions: Sequence[Conversion], rows: Sequence[ForeignRow]
) -> ForeignCash:
    """Value the foreign `rows` in PLN, replaying them with the `conversions` in
    date order. Within a day they follow the file backwards, as the ledger replays
    the same rows: the export lists the newest operation first, so a conversion
    that funds a purchase is listed below it."""
    events: list[tuple[datetime, int, Conversion | ForeignRow]] = [
        (c.day, -min(c.row_out, c.row_in), c) for c in conversions
    ]
    events += [(r.day, -r.index, r) for r in rows]
    events.sort(key=lambda event: event[:2])

    pools = _Pools(conversions)
    cents = _Cents()
    result = ForeignCash()
    for day, _, event in events:
        if isinstance(event, Conversion):
            _convert(pools, cents, event, result)
        else:
            _value_row(pools, cents, event, day, result)
    return result


def _convert(
    pools: _Pools, cents: _Cents, conversion: Conversion, result: ForeignCash
) -> None:
    if conversion.currency_out == BASE_CURRENCY:
        cost: Decimal | None = conversion.amount_out
    else:
        cost = pools.spend(
            conversion.currency_out, conversion.amount_out, conversion.day
        )
    if cost is None:
        result.unvalued.update((conversion.row_out, conversion.row_in))
        return
    if conversion.currency_in != BASE_CURRENCY:
        pools.add(conversion.currency_in, conversion.amount_in, cost)
        return
    difference = cents.book(conversion.amount_in - cost)
    if difference != _ZERO:
        result.exchange_results.append(
            ExchangeResult(
                row_index=conversion.row_in,
                day=conversion.day,
                currency=conversion.currency_out,
                amount=difference,
            )
        )


def _value_row(
    pools: _Pools, cents: _Cents, row: ForeignRow, day: datetime, result: ForeignCash
) -> None:
    if row.amount == _ZERO:
        result.pln_amounts[row.index] = _ZERO
        return
    units = abs(row.amount)
    value = (
        pools.spend(row.currency, units, day)
        if row.amount < _ZERO
        else pools.earn(row.currency, units, day)
    )
    if value is None:
        result.unvalued.add(row.index)
        return
    result.pln_amounts[row.index] = cents.book(value if row.amount >= _ZERO else -value)

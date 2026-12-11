"""Random accounts through the foreign-cash pools: the ledger's cash must follow
the account (PLN held plus foreign cash at cost) whatever the day looks like."""

import random
from collections.abc import Callable
from datetime import datetime, timedelta
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal

import pytest

from app.infrastructure.import_parsers.bos_currency import (
    Conversion,
    ForeignRow,
    value_foreign_cash,
)

D = Decimal
GROSZ = D("0.01")
FOREIGN = ("USD", "EUR")


def _q(value: Decimal) -> Decimal:
    return value.quantize(GROSZ, rounding=ROUND_HALF_UP)


class _Account:
    """A chronological history that never overdraws a currency."""

    def __init__(self, rng: random.Random) -> None:
        self.rng = rng
        self.balance = {"PLN": D(0), "USD": D(0), "EUR": D(0)}
        self.deposit = D(0)
        self.day = datetime(2025, 1, 2)
        self.events: list[Conversion | ForeignRow] = []

    def _share(self, balance: Decimal) -> Decimal:
        return _q(balance * D(str(self.rng.uniform(0.2, 1.0))))

    def _rate(self, low: float, high: float) -> Decimal:
        return D(str(round(self.rng.uniform(low, high), 4)))

    def _convert(self, source: str, target: str) -> None:
        if self.balance[source] <= 0:
            return
        if source == "PLN":
            rate = self._rate(3.4, 4.9)
            got = (self._share(self.balance["PLN"]) / rate).quantize(
                GROSZ, rounding=ROUND_DOWN
            )
            out = _q(got * rate)
        else:
            out = self._share(self.balance[source])
            got = _q(
                out
                * (self._rate(3.4, 4.9) if target == "PLN" else self._rate(0.83, 1.2))
            )
        if out <= 0 or got <= 0 or out > self.balance[source]:
            return
        self.balance[source] -= out
        self.balance[target] += got
        # Row numbers are given by `export`, once the order of the file is known.
        self.events.append(Conversion(0, 0, self.day, source, out, target, got))

    def _row(self, currency: str, amount: Decimal) -> None:
        self.balance[currency] += amount
        self.events.append(ForeignRow(0, self.day, currency, amount))

    def _spend(self) -> None:
        currency = self.rng.choice(FOREIGN)
        if self.balance[currency] > 0:
            self._row(currency, -self._share(self.balance[currency]))

    def _earn(self) -> None:
        currency = self.rng.choice(FOREIGN)
        self._row(currency, _q(D(self.rng.randint(1, 400)) + D(self.rng.random())))

    def run(self, days: int) -> None:
        self.deposit = self.balance["PLN"] = D(self.rng.randint(2000, 9000))
        for currency in FOREIGN:  # the file knows a rate of each currency
            self._convert("PLN", currency)
        steps: list[Callable[[], None]] = [
            lambda: self._convert("PLN", self.rng.choice(FOREIGN)),
            lambda: self._convert(*self.rng.choice([("EUR", "USD"), ("USD", "EUR")])),
            lambda: self._convert(self.rng.choice(FOREIGN), "PLN"),
            self._spend,
            self._spend,
            self._earn,
        ]
        for _ in range(days):
            self.day += timedelta(days=self.rng.randint(0, 3))
            for _ in range(self.rng.randint(1, 3)):
                self.rng.choice(steps)()
        self.day += timedelta(days=1)
        for currency in FOREIGN:  # nothing foreign is left: only PLN is held
            if self.balance[currency] > 0:
                self._row(currency, -self.balance[currency])

    def export(self) -> tuple[list[Conversion], list[ForeignRow]]:
        """Number the rows as the export lists them: the newest operation first,
        the two rows of a conversion next to each other."""
        conversions: list[Conversion] = []
        rows: list[ForeignRow] = []
        index = 0
        for event in reversed(self.events):
            if isinstance(event, Conversion):
                conversions.append(
                    Conversion(
                        index,
                        index + 1,
                        event.day,
                        event.currency_out,
                        event.amount_out,
                        event.currency_in,
                        event.amount_in,
                    )
                )
                index += 2
            else:
                rows.append(ForeignRow(index, event.day, event.currency, event.amount))
                index += 1
        return conversions, rows


@pytest.mark.parametrize("seed", range(300))
def test_ledger_cash_follows_the_account(seed: int) -> None:
    account = _Account(random.Random(seed))
    account.run(days=random.Random(seed + 1).randint(5, 40))
    conversions, rows = account.export()

    result = value_foreign_cash(conversions, rows)

    assert result.unvalued == set()
    # The ledger replays the file backwards: the oldest operation first.
    by_index = {row.index: row for row in rows}
    positions = sorted({*by_index, *(c.row_in for c in conversions)}, reverse=True)
    cash = account.deposit
    for index in positions:
        amounts = [r.amount for r in result.exchange_results if r.row_index == index]
        if index in by_index:
            amounts.append(result.pln_amounts[index])
        for amount in amounts:
            # A fee or a purchase beyond the cash the ledger holds is refused.
            assert amount >= 0 or cash >= -amount
            cash += amount
    # No foreign cash is left, so the ledger holds exactly the account's PLN.
    assert cash == account.balance["PLN"]

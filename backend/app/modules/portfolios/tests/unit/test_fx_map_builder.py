"""`FxMapBuilder` - cross rates between currencies, from the stored
"USD per one unit" rates of `assets` (E0.1); whether a currency has a rate at
all comes from the rate history (`quoted_currency_ids`), not from its value."""

from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from app.modules.portfolios.services.fx import FxMapBuilder

D = Decimal
USD, EUR, PLN, GBP = 1, 2, 3, 4


def _currency(currency_id: int, code: str, rate: str) -> SimpleNamespace:
    return SimpleNamespace(id=currency_id, code=code, exchange_rate=D(rate))


@pytest.fixture
def currencies() -> MagicMock:
    service = MagicMock()
    service.list_currencies.return_value = [
        _currency(USD, "USD", "1"),
        _currency(EUR, "EUR", "1.08"),
        _currency(PLN, "PLN", "0.25"),
    ]
    return service


@pytest.fixture
def history() -> MagicMock:
    """`assets.FxRateService`: USD, EUR and PLN have stored rates; GBP never."""
    service = MagicMock()
    service.quoted_currency_ids.return_value = {USD, EUR, PLN}
    return service


@pytest.fixture
def builder(currencies: MagicMock, history: MagicMock) -> FxMapBuilder:
    return FxMapBuilder(currencies, history)


def test_builds_cross_rates_for_a_pln_base(builder: FxMapBuilder) -> None:
    rates = builder.build([PLN])

    assert rates == {(USD, PLN): D("4"), (EUR, PLN): D("4.32")}


def test_builds_the_rates_of_every_requested_base(builder: FxMapBuilder) -> None:
    rates = builder.build([PLN, USD])

    assert rates[(EUR, PLN)] == D("4.32")
    assert rates[(PLN, USD)] == D("0.25")
    assert rates[(EUR, USD)] == D("1.08")
    assert set(rates) == {
        (USD, PLN),
        (EUR, PLN),
        (PLN, USD),
        (EUR, USD),
    }


def test_rates_keep_the_full_decimal_precision(builder: FxMapBuilder) -> None:
    rates = builder.build([EUR])

    assert rates[(PLN, EUR)] == D("0.25") / D("1.08")
    assert str(rates[(PLN, EUR)]) == "0.2314814814814814814814814815"


def test_a_currency_is_never_paired_with_itself(builder: FxMapBuilder) -> None:
    rates = builder.build([PLN, EUR])

    assert (PLN, PLN) not in rates
    assert (EUR, EUR) not in rates


def test_a_currency_still_at_the_default_rate_has_no_rate(
    currencies: MagicMock, history: MagicMock
) -> None:
    currencies.list_currencies.return_value.append(_currency(GBP, "GBP", "1"))

    rates = FxMapBuilder(currencies, history).build([PLN, GBP])

    assert all(GBP not in pair for pair in rates)


def test_usd_counts_as_having_a_rate_even_at_one(
    currencies: MagicMock, history: MagicMock
) -> None:
    rates = FxMapBuilder(currencies, history).build([PLN])

    assert rates[(USD, PLN)] == D("4")


def test_usd_is_always_one_whatever_its_stored_rate(
    currencies: MagicMock, history: MagicMock
) -> None:
    currencies.list_currencies.return_value[0] = _currency(USD, "USD", "7")

    rates = FxMapBuilder(currencies, history).build([PLN])

    assert rates[(USD, PLN)] == D("4")


def test_a_base_without_a_rate_gets_no_rates(
    currencies: MagicMock, history: MagicMock
) -> None:
    currencies.list_currencies.return_value.append(_currency(GBP, "GBP", "1"))

    rates = FxMapBuilder(currencies, history).build([GBP])

    assert rates == {}


def test_a_zero_rate_is_skipped_without_dividing_by_zero(
    currencies: MagicMock, history: MagicMock
) -> None:
    currencies.list_currencies.return_value.append(_currency(GBP, "GBP", "0"))
    history.quoted_currency_ids.return_value = {USD, EUR, PLN, GBP}

    rates = FxMapBuilder(currencies, history).build([PLN, GBP])

    assert all(GBP not in pair for pair in rates)


def test_currencies_are_read_once_per_build(
    builder: FxMapBuilder, currencies: MagicMock
) -> None:
    builder.build([PLN, EUR, USD])

    currencies.list_currencies.assert_called_once_with()


def test_no_requested_base_gives_an_empty_map(builder: FxMapBuilder) -> None:
    assert builder.build([]) == {}


def test_a_quoted_rate_of_exactly_one_is_a_rate(
    currencies: MagicMock, history: MagicMock
) -> None:
    """Regression: the old guess "1 means no quote" refused a currency whose
    stored rate really was 1; the history decides now."""
    currencies.list_currencies.return_value.append(_currency(GBP, "GBP", "1"))
    history.quoted_currency_ids.return_value = {USD, EUR, PLN, GBP}

    rates = FxMapBuilder(currencies, history).build([PLN])

    assert rates[(GBP, PLN)] == D("4")


def test_a_cached_rate_without_history_is_not_a_rate(
    currencies: MagicMock, history: MagicMock
) -> None:
    history.quoted_currency_ids.return_value = {USD, PLN}

    rates = FxMapBuilder(currencies, history).build([PLN])

    assert rates == {(USD, PLN): D("4")}

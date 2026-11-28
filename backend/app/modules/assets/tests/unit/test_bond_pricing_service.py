"""`BondPricingService.refresh_bond_prices` must commit in one transaction
(ADR-0001), isolating one bond's failure from the rest via a savepoint, and
write every price through `PriceService.record_closes` - the one write path
that re-derives the `current_price` cache (a manual close keeps outranking a
synthetic one, ADR-0015).

`price_repo` wires a real `SQLRepository.transaction()`/`savepoint()` to a
mocked session (see `conftest.py`), so `session.commit` reflects what the
service actually did."""

from contextlib import nullcontext
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from app.modules.assets.services.bond_pricing import BondPricingService

TODAY = date(2027, 10, 7)

EDO_TERMS = SimpleNamespace(
    bond_symbol="EDO",
    series_code="EDO1036",
    nominal_value=Decimal("100.00"),
    issue_date=date(2026, 10, 1),
    maturity_date=date(2036, 10, 1),
    capitalization="annual",
    first_period_rate=Decimal("5.35"),
    reference_type="cpi",
    margin=Decimal("2.00"),
    redemption_fee=Decimal("3.00"),
)


@pytest.fixture
def bond_data() -> MagicMock:
    mock = MagicMock()
    mock.find_terms.return_value = EDO_TERMS
    return mock


@pytest.fixture
def prices() -> MagicMock:
    mock = MagicMock()
    mock.record_closes.return_value = 1
    return mock


@pytest.fixture
def service(
    bond_data: MagicMock, prices: MagicMock, price_repo: MagicMock
) -> BondPricingService:
    price_repo.savepoint.side_effect = nullcontext
    return BondPricingService(bond_data, prices, price_repo)


def _bond_asset(asset_id: int = 1, currency_id: int = 7) -> SimpleNamespace:
    return SimpleNamespace(
        id=asset_id, currency_id=currency_id, current_price=Decimal("0")
    )


def test_refresh_bond_prices_commits_in_one_transaction(
    service: BondPricingService, prices: MagicMock, session: MagicMock
) -> None:
    bond = _bond_asset()

    ok = service.refresh_bond_prices([bond], TODAY)

    assert ok == 1
    prices.record_closes.assert_called_once()
    args, kwargs = prices.record_closes.call_args
    assert args[0] is bond
    (day, price), *_ = args[1].items()
    assert day == TODAY
    assert price > Decimal("100")  # a year of accrual on top of the nominal
    assert kwargs == {"source": "bonds", "is_synthetic": True}
    session.commit.assert_called_once()
    session.rollback.assert_not_called()


def test_the_cache_is_left_to_the_price_history(
    service: BondPricingService,
) -> None:
    """Regression: the service used to set `current_price` itself, so a bond's
    synthetic price overwrote a manual close of the same day in the cache."""
    bond = _bond_asset()

    service.refresh_bond_prices([bond], TODAY)

    assert bond.current_price == Decimal("0")


def test_a_price_the_column_cannot_hold_is_not_counted(
    service: BondPricingService, prices: MagicMock
) -> None:
    prices.record_closes.return_value = 0  # dropped by `storable`

    assert service.refresh_bond_prices([_bond_asset()], TODAY) == 0


def test_refresh_bond_prices_skips_bonds_without_registered_terms(
    service: BondPricingService,
    bond_data: MagicMock,
    prices: MagicMock,
    session: MagicMock,
) -> None:
    bond_data.find_terms.return_value = None
    bond = _bond_asset()

    assert service.refresh_bond_prices([bond], TODAY) == 0

    prices.record_closes.assert_not_called()
    session.commit.assert_called_once()  # empty transaction still commits


def test_refresh_bond_prices_one_failure_does_not_lose_the_others(
    service: BondPricingService,
    bond_data: MagicMock,
    prices: MagicMock,
    session: MagicMock,
) -> None:
    broken_terms = SimpleNamespace(**{**vars(EDO_TERMS), "first_period_rate": None})
    bond_data.find_terms.side_effect = [broken_terms, EDO_TERMS]
    broken, healthy = _bond_asset(1), _bond_asset(2)

    ok = service.refresh_bond_prices([broken, healthy], TODAY)

    assert ok == 1
    prices.record_closes.assert_called_once()
    assert prices.record_closes.call_args.args[0] is healthy
    session.commit.assert_called_once()
    session.rollback.assert_not_called()  # savepoint absorbs it, not the outer tx

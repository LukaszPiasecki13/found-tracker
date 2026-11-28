"""`BondDataService`: `register_series` commits in one transaction (ADR-0001);
manual registration, the provider lookup and the provider sync (manual terms
always win) live here, not in the router or the entrypoint.

The `bond_terms_repo` fixture wires a real `SQLRepository.transaction()` to a
mocked session (see `conftest.py`), so `session.commit`/`rollback` reflect
what the service actually did - not just what a fully-mocked repo claims."""

from datetime import UTC, date, datetime
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from app.core.errors import BondDataUnavailableError, BondTermsNotFoundError
from app.core.market_data import BondTerms as BondTermsPort
from app.modules.assets.exceptions import AssetNotABondError, InvalidBondTermsError
from app.modules.assets.services.bond_data import BondDataService

EDO_TERMS: dict[str, object] = {
    "asset_id": 1,
    "bond_symbol": "EDO",
    "series_code": "EDO1036",
    "nominal_value": Decimal("100.00"),
    "issue_date": date(2026, 10, 1),
    "maturity_date": date(2036, 10, 1),
    "capitalization": "annual",
    "first_period_rate": Decimal("5.35"),
    "reference_type": "cpi",
    "margin": Decimal("2.00"),
    "redemption_fee": Decimal("3.00"),
}


NOW = datetime(2026, 11, 28, 6, tzinfo=UTC)

PORT_TERMS = BondTermsPort(
    **{key: value for key, value in EDO_TERMS.items() if key != "asset_id"}
)


@pytest.fixture
def provider() -> MagicMock:
    return MagicMock()


@pytest.fixture
def service(
    bond_terms_repo: MagicMock, asset_repo: MagicMock, provider: MagicMock
) -> BondDataService:
    return BondDataService(bond_terms_repo, asset_repo, provider, now=lambda: NOW)


def _asset(
    asset_id: int = 1, asset_type: str = "bond", *, archived: bool = False
) -> SimpleNamespace:
    return SimpleNamespace(
        id=asset_id,
        ticker=f"BOND{asset_id}",
        asset_type=asset_type,
        archived_at=NOW if archived else None,
    )


# --- lookup_series ---


def test_lookup_series_normalizes_the_code(
    service: BondDataService, provider: MagicMock
) -> None:
    provider.fetch_series.return_value = PORT_TERMS

    assert service.lookup_series(" edo1036 ") is PORT_TERMS
    provider.fetch_series.assert_called_once_with("EDO1036")


def test_lookup_series_unknown_to_the_provider_is_not_found(
    service: BondDataService, provider: MagicMock
) -> None:
    provider.fetch_series.return_value = None

    with pytest.raises(BondTermsNotFoundError):
        service.lookup_series("ZZZ9999")


# --- register_manual ---


def test_register_manual_stores_the_terms_as_manual(
    service: BondDataService,
    asset_repo: MagicMock,
    bond_terms_repo: MagicMock,
    session: MagicMock,
) -> None:
    asset_repo.get_by_id.return_value = _asset()

    service.register_manual(1, PORT_TERMS)

    _, kwargs = bond_terms_repo.upsert.call_args
    assert kwargs["asset_id"] == 1
    assert kwargs["source"] == "manual"
    assert kwargs["series_code"] == "EDO1036"
    session.commit.assert_called_once()


def test_register_manual_refuses_an_asset_that_is_not_a_bond(
    service: BondDataService, asset_repo: MagicMock, bond_terms_repo: MagicMock
) -> None:
    asset_repo.get_by_id.return_value = _asset(asset_type="stock")

    with pytest.raises(AssetNotABondError):
        service.register_manual(1, PORT_TERMS)
    bond_terms_repo.upsert.assert_not_called()


# --- sync_from_provider ---


def test_sync_registers_provider_terms_when_none_exist(
    service: BondDataService, provider: MagicMock, bond_terms_repo: MagicMock
) -> None:
    bond_terms_repo.find_by_asset_id.return_value = None
    provider.fetch_series.return_value = PORT_TERMS

    assert service.sync_from_provider([_asset()]) == 1

    provider.fetch_series.assert_called_once_with("BOND1")
    _, kwargs = bond_terms_repo.upsert.call_args
    assert kwargs["source"] == "bonds"
    assert kwargs["fetched_at"] == NOW


def test_sync_never_overwrites_a_manual_override(
    service: BondDataService, provider: MagicMock, bond_terms_repo: MagicMock
) -> None:
    bond_terms_repo.find_by_asset_id.return_value = SimpleNamespace(source="manual")

    assert service.sync_from_provider([_asset()]) == 1

    provider.fetch_series.assert_not_called()
    bond_terms_repo.upsert.assert_not_called()


@pytest.mark.parametrize(
    "outcome", [None, BondDataUnavailableError("down")], ids=["unknown", "outage"]
)
def test_sync_skips_a_series_it_cannot_fetch(
    service: BondDataService,
    provider: MagicMock,
    bond_terms_repo: MagicMock,
    outcome: object,
) -> None:
    bond_terms_repo.find_by_asset_id.return_value = None
    if isinstance(outcome, Exception):
        provider.fetch_series.side_effect = outcome
    else:
        provider.fetch_series.return_value = outcome

    assert service.sync_from_provider([_asset()]) == 0
    bond_terms_repo.upsert.assert_not_called()


def test_sync_ignores_archived_assets_and_non_bonds(
    service: BondDataService, provider: MagicMock
) -> None:
    assets = [_asset(1, archived=True), _asset(2, asset_type="stock")]

    assert service.sync_from_provider(assets) == 0
    provider.fetch_series.assert_not_called()


def test_register_series_commits_in_one_transaction(
    service: BondDataService, bond_terms_repo: MagicMock, session: MagicMock
) -> None:
    saved = SimpleNamespace(**EDO_TERMS)
    bond_terms_repo.upsert.return_value = saved

    assert service.register_series(**EDO_TERMS) is saved

    bond_terms_repo.upsert.assert_called_once_with(
        **EDO_TERMS, source="bonds", fetched_at=None
    )
    session.commit.assert_called_once()
    session.rollback.assert_not_called()


def test_register_series_rejects_maturity_before_issue(
    service: BondDataService, bond_terms_repo: MagicMock, session: MagicMock
) -> None:
    bad_terms = EDO_TERMS | {"maturity_date": date(2020, 1, 1)}

    with pytest.raises(
        InvalidBondTermsError, match="Maturity date must be after issue date"
    ):
        service.register_series(**bad_terms)

    bond_terms_repo.upsert.assert_not_called()
    session.commit.assert_not_called()


def test_find_terms_delegates_to_repository(
    service: BondDataService, bond_terms_repo: MagicMock
) -> None:
    bond_terms_repo.find_by_asset_id.return_value = None

    assert service.find_terms(1) is None
    bond_terms_repo.find_by_asset_id.assert_called_once_with(1)

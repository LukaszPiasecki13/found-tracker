"""Bond data service: bond series terms - registration, lookup, provider sync."""

from collections.abc import Callable, Iterable
from datetime import UTC, date, datetime
from decimal import Decimal

from app.core.errors import BondDataUnavailableError, BondTermsNotFoundError
from app.core.market_data import BondDataProvider
from app.core.market_data import BondTerms as BondTermsPort
from app.modules.assets.constants import SOURCE_BONDS, SOURCE_MANUAL
from app.modules.assets.exceptions import AssetNotABondError, InvalidBondTermsError
from app.modules.assets.models.assets import Asset
from app.modules.assets.models.bond_terms import BondTerms
from app.modules.assets.repositories.assets import AssetRepository
from app.modules.assets.repositories.bond_terms import BondTermsRepository

BOND_ASSET_TYPE = "bond"


def _utc_now() -> datetime:
    return datetime.now(UTC)


class BondDataService:
    """Manages bond series data: registration, lookup, and validation.

    `source="manual"` terms are authoritative: the provider sync never
    overwrites them."""

    def __init__(
        self,
        repository: BondTermsRepository,
        asset_repository: AssetRepository,
        provider: BondDataProvider,
        now: Callable[[], datetime] = _utc_now,
    ) -> None:
        self._repo = repository
        self._assets = asset_repository
        self._provider = provider
        self._now = now

    def get_terms(self, asset_id: int) -> BondTerms:
        """Get bond terms for an asset or raise BondTermsNotFoundError."""
        return self._repo.get_by_asset_id(asset_id)

    def find_terms(self, asset_id: int) -> BondTerms | None:
        """Find bond terms for an asset, or None if not registered."""
        return self._repo.find_by_asset_id(asset_id)

    def lookup_series(self, series_code: str) -> BondTermsPort:
        """The provider's terms of a series, to prefill a registration form.
        Raises BondTermsNotFoundError (the provider does not know the series),
        BondDataUnavailableError (the provider cannot be reached)."""
        code = series_code.strip().upper()
        terms = self._provider.fetch_series(code)
        if terms is None:
            raise BondTermsNotFoundError(f"Bond series {code} not found")
        return terms

    def register_manual(self, asset_id: int, terms: BondTermsPort) -> BondTerms:
        """Register (or replace) the terms backing a bond asset as
        `source="manual"`, so the provider sync never overwrites them. Raises
        AssetNotFoundError, AssetNotABondError, InvalidBondTermsError."""
        asset = self._assets.get_by_id(asset_id)
        if asset.asset_type != BOND_ASSET_TYPE:
            raise AssetNotABondError
        return self._register(asset.id, terms, source=SOURCE_MANUAL)

    def sync_from_provider(self, assets: Iterable[Asset]) -> int:
        """Fetch the provider's terms of every active bond among `assets` that has
        no manual terms; returns how many bonds have terms afterwards (manual
        ones included). A series the provider does not know, or a provider
        outage, skips that bond - it is not an error."""
        ok = 0
        for asset in assets:
            if asset.archived_at is not None or asset.asset_type != BOND_ASSET_TYPE:
                continue
            existing = self.find_terms(asset.id)
            if existing is not None and existing.source == SOURCE_MANUAL:
                ok += 1  # authoritative terms, nothing to do
                continue
            try:
                terms = self._provider.fetch_series(asset.ticker)
            except BondDataUnavailableError:
                continue
            if terms is None:
                continue
            self._register(asset.id, terms, source=SOURCE_BONDS, fetched_at=self._now())
            ok += 1
        return ok

    def _register(
        self,
        asset_id: int,
        terms: BondTermsPort,
        *,
        source: str,
        fetched_at: datetime | None = None,
    ) -> BondTerms:
        return self.register_series(
            asset_id=asset_id,
            bond_symbol=terms.bond_symbol,
            series_code=terms.series_code,
            nominal_value=terms.nominal_value,
            issue_date=terms.issue_date,
            maturity_date=terms.maturity_date,
            capitalization=terms.capitalization,
            first_period_rate=terms.first_period_rate,
            reference_type=terms.reference_type,
            margin=terms.margin,
            redemption_fee=terms.redemption_fee,
            source=source,
            fetched_at=fetched_at,
        )

    def register_series(
        self,
        asset_id: int,
        bond_symbol: str,
        series_code: str,
        nominal_value: Decimal,
        issue_date: date,
        maturity_date: date,
        capitalization: str,
        first_period_rate: Decimal | None,
        reference_type: str | None,
        margin: Decimal | None,
        redemption_fee: Decimal,
        source: str = SOURCE_BONDS,
        fetched_at: datetime | None = None,
    ) -> BondTerms:
        """Register or update bond series parameters for an asset.

        Validates that maturity_date > issue_date and first_period_rate >= 0 if present.
        """
        self._validate_bond_terms(issue_date, maturity_date, first_period_rate, margin)

        with self._repo.transaction():
            return self._repo.upsert(
                asset_id=asset_id,
                bond_symbol=bond_symbol,
                series_code=series_code,
                nominal_value=nominal_value,
                issue_date=issue_date,
                maturity_date=maturity_date,
                capitalization=capitalization,
                first_period_rate=first_period_rate,
                reference_type=reference_type,
                margin=margin,
                redemption_fee=redemption_fee,
                source=source,
                fetched_at=fetched_at,
            )

    @staticmethod
    def _validate_bond_terms(
        issue_date: date,
        maturity_date: date,
        first_period_rate: Decimal | None,
        margin: Decimal | None,
    ) -> None:
        """Validate bond terms for consistency."""
        if maturity_date <= issue_date:
            raise InvalidBondTermsError("Maturity date must be after issue date")

        if first_period_rate is not None and first_period_rate < Decimal("0"):
            raise InvalidBondTermsError("First period rate must be non-negative")

        if margin is not None and margin < Decimal("0"):
            raise InvalidBondTermsError("Margin must be non-negative")

    def to_port(self, orm: BondTerms) -> BondTermsPort:
        """Convert ORM model to port dataclass."""
        return BondTermsPort(
            bond_symbol=orm.bond_symbol,
            series_code=orm.series_code,
            nominal_value=orm.nominal_value,
            issue_date=orm.issue_date,
            maturity_date=orm.maturity_date,
            capitalization=orm.capitalization,
            first_period_rate=orm.first_period_rate,
            reference_type=orm.reference_type,
            margin=orm.margin,
            redemption_fee=orm.redemption_fee,
        )

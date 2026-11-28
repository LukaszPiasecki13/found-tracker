"""Bond pricing service: calculates and stores synthetic bond prices."""

from collections.abc import Mapping
from datetime import date
from decimal import Decimal

from app.core.errors import BondAccrualFailedError
from app.modules.assets.constants import SOURCE_BONDS
from app.modules.assets.domain.bond_accrual import BondTerms as DomainBondTerms
from app.modules.assets.domain.bond_accrual import accrue_interest
from app.modules.assets.models.assets import Asset
from app.modules.assets.models.bond_terms import BondTerms
from app.modules.assets.repositories.prices import PriceRepository
from app.modules.assets.services.bond_data import BondDataService
from app.modules.assets.services.prices import PriceService


def _to_domain_terms(orm: BondTerms) -> DomainBondTerms:
    """Convert the ORM `BondTerms` row to the domain layer's own copy of the
    dataclass (domain/ may depend only on stdlib, never on an ORM model)."""
    return DomainBondTerms(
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


class BondPricingService:
    """Calculates and stores synthetic bond prices (daily accrual).

    Prices are written through `PriceService.record_closes`, the one write path
    of the history: it drops values the column cannot hold and re-derives the
    `current_price` cache, so a manual close keeps outranking the synthetic one
    (ADR-0015)."""

    def __init__(
        self,
        bond_data: BondDataService,
        prices: PriceService,
        price_repo: PriceRepository,
    ) -> None:
        self._bond_data = bond_data
        self._prices = prices
        # The transaction boundary only; every write goes through `prices`.
        self._price_repo = price_repo

    def calculate_price(
        self,
        terms: BondTerms,
        as_of: date,
        nbp_rate: Decimal | None = None,
        cpi_history: Mapping[date, Decimal] | None = None,
    ) -> Decimal:
        """Calculate synthetic price for a bond on a given date.

        Formula: nominal_value * accrue_interest_coefficient

        Raises BondAccrualFailedError if calculation fails (e.g., invalid dates).
        """
        try:
            domain_terms = _to_domain_terms(terms)
            coefficient = accrue_interest(domain_terms, as_of, nbp_rate, cpi_history)
            return terms.nominal_value * coefficient
        except (ValueError, TypeError) as e:
            raise BondAccrualFailedError(
                f"Failed to calculate bond price for {terms.series_code}: {e!s}"
            ) from e

    def refresh_bond_prices(
        self,
        bonds: list[Asset],
        as_of: date,
        nbp_rate: Decimal | None = None,
        cpi_history: Mapping[date, Decimal] | None = None,
    ) -> int:
        """Calculate and store the synthetic price of each bond on `as_of`
        (`source="bonds"`, synthetic); returns how many were stored.

        A bond without registered terms, one whose accrual cannot be computed
        (e.g. a missing CPI reading) and one whose price does not fit the
        column are skipped; one bond failing never rolls back the others.
        """
        ok_count = 0
        with self._price_repo.transaction():
            for bond_asset in bonds:
                terms_orm = self._bond_data.find_terms(bond_asset.id)
                if terms_orm is None:
                    continue
                try:
                    with self._price_repo.savepoint():
                        synthetic_price = self.calculate_price(
                            terms_orm, as_of, nbp_rate, cpi_history
                        )
                        stored = self._prices.record_closes(
                            bond_asset,
                            {as_of: synthetic_price},
                            source=SOURCE_BONDS,
                            is_synthetic=True,
                        )
                except BondAccrualFailedError:
                    continue
                ok_count += stored
        return ok_count

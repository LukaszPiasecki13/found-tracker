"""Operations on `assets` that run outside an HTTP request (ADR-0002): the
scheduled and manual refreshes of prices and exchange rates.

Each takes the `SessionScope` to run in (default: the real one), so tests and a
future CLI driver share the same functions. Both jobs are idempotent for daily
closes: a second run on the same day rewrites the same rows (the cached current
price and rate are overwritten with the newest value). A failing ticker or
currency is counted in `failed` and never stops the rest. HTTP requests never
call the provider except through `refresh_prices`, started as a background task
by `POST /assets/refresh-prices`.
"""

import logging
from collections.abc import Sequence
from contextlib import suppress
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from sqlalchemy.exc import SQLAlchemyError

from app.core.dependencies import SessionScope, session_scope
from app.core.errors import APIError, BondDataUnavailableError
from app.core.utils import utc_today
from app.modules.assets import wiring as assets_wiring
from app.modules.assets.models.assets import Asset
from app.modules.assets.services.assets import AssetService
from app.modules.assets.wiring import (
    build_asset_service,
    build_bond_data_service,
    build_bond_pricing_service,
    build_daily_refresh_service,
    build_market_data_service,
)

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class RefreshResult:
    """How many items were stored (`ok`) and how many were skipped (`failed`:
    no quote, provider outage, unusable value)."""

    ok: int
    failed: int


def refresh_prices(
    asset_ids: Sequence[int] | None = None, scope: SessionScope = session_scope
) -> RefreshResult:
    """Store today's provider price of the given assets, or of every active
    (non-archived) asset when `asset_ids` is `None`. Archived assets are left out
    of both counts."""
    with scope() as session:
        assets = build_asset_service(session)
        market_data = build_market_data_service(session)
        selected = (
            assets.list_assets()
            if asset_ids is None
            else assets.list_by_ids(list(asset_ids))
        )
        active = [asset for asset in selected if asset.archived_at is None]
        ok = market_data.refresh_asset_prices(active)
        return RefreshResult(ok=ok, failed=len(active) - ok)


def refresh_fx_rates(scope: SessionScope = session_scope) -> RefreshResult:
    """Store today's provider rate of every currency to the system currency (the
    system currency itself counts as `ok`)."""
    with scope() as session:
        market_data = build_market_data_service(session)
        total = len(market_data.list_currency_codes())
        ok = market_data.refresh_currency_rates()
        return RefreshResult(ok=ok, failed=total - ok)


def sync_bond_terms(
    asset_ids: Sequence[int] | None = None, scope: SessionScope = session_scope
) -> RefreshResult:
    """Fetch bond series terms from the provider for bond assets that have no
    manually-entered terms (`source="manual"` always wins and is never
    overwritten automatically). A series the provider does not know about is
    skipped, not an error; a provider outage counts every selected bond as
    failed rather than stopping the run."""
    with scope() as session:
        active_bonds = _active_bonds(build_asset_service(session), asset_ids)
        ok = build_bond_data_service(session).sync_from_provider(active_bonds)
        return RefreshResult(ok=ok, failed=len(active_bonds) - ok)


def refresh_bond_prices(
    asset_ids: Sequence[int] | None = None, scope: SessionScope = session_scope
) -> RefreshResult:
    """Calculate and store today's synthetic prices for registered bonds.

    For each non-archived bond asset:
    1. Load BondTerms (skip if missing)
    2. Calculate accrual coefficient (skip on error). Each capitalization
       year looks up its own CPI reading from the provider's full history
       (falls back to the margin alone for a year with no reading, per
       `accrue_interest`). The NBP reference rate is not fetched here:
       ROR/DOR (the only types that key off it) pay their coupon out in
       cash rather than capitalizing it into price, so `accrue_interest`
       never consumes it for pricing.
    3. Store synthetic price = nominal * coefficient to assets_price
    4. Update Asset.current_price cache

    Each bond contributes to the count only if all steps succeed.
    """
    with scope() as session:
        active_bonds = _active_bonds(build_asset_service(session), asset_ids)
        bond_pricing = build_bond_pricing_service(session)
        provider = assets_wiring.build_bond_data_provider()
        cpi_history: dict[date, Decimal] | None = None
        with suppress(BondDataUnavailableError):
            cpi_history = provider.fetch_cpi_history()  # None on outage
        ok = bond_pricing.refresh_bond_prices(
            active_bonds, utc_today(), cpi_history=cpi_history
        )
        return RefreshResult(ok=ok, failed=len(active_bonds) - ok)


def daily_refresh(scope: SessionScope = session_scope) -> None:
    """The day's job (ADR-0017): the benchmark index assets, today's FX rates,
    stock/ETF prices, bond series terms, and bond prices, then the run is marked
    finished. A failed run is not marked finished and may be started again after
    `STALE_RUN_AFTER`; a rerun rewrites the same rows."""
    day = utc_today()
    # The benchmark indices exist before the prices are refreshed, so they get
    # today's close like every asset (idempotent). A failure here (a race creating
    # an asset, an unknown currency) must not stop the day's rates and prices.
    try:
        seed_benchmark_assets(scope)
    except APIError, SQLAlchemyError:
        logger.exception("Seeding the benchmark assets failed; refreshing the rest")
    refresh_fx_rates(scope)
    refresh_prices(None, scope)
    sync_bond_terms(None, scope)
    refresh_bond_prices(None, scope)
    with scope() as session:
        build_daily_refresh_service(session).finish(day)


@dataclass(frozen=True, slots=True)
class SeedBenchmarkAssetsResult:
    """Result of seeding benchmark assets."""

    asset_ids: list[int]


def seed_benchmark_assets(
    scope: SessionScope = session_scope,
) -> SeedBenchmarkAssetsResult:
    """Create the benchmark assets (S&P500, Nasdaq-100, WIG20) that do not exist
    yet, as `asset_type="index"` (`AssetService.seed_benchmarks`). Idempotent."""
    with scope() as session:
        asset_ids = build_asset_service(session).seed_benchmarks()
    return SeedBenchmarkAssetsResult(asset_ids=asset_ids)


def _active_bonds(assets: AssetService, asset_ids: Sequence[int] | None) -> list[Asset]:
    """The non-archived bond assets among `asset_ids` (every asset when `None`)."""
    selected = (
        assets.list_assets()
        if asset_ids is None
        else assets.list_by_ids(list(asset_ids))
    )
    return [a for a in selected if a.archived_at is None and a.asset_type == "bond"]

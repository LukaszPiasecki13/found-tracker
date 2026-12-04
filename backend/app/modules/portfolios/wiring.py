"""Composition root for portfolios (ADR-0002): the only place that assembles its
services - and the domain components they talk to (ADR-0005, DOM-10). No
FastAPI, no `dependencies.py`, no commit.

Services of `assets` come from its own builders, called through the module
import (`assets_wiring.build_x`) so a cycle between `wiring.py` files stays
harmless.
"""

from sqlalchemy.orm import Session

from app.core.import_parser import ImportParser
from app.core.security_reference import SecurityReferenceProvider
from app.infrastructure.import_parsers import BosParser, XtbParser
from app.infrastructure.market_data.cache import TtlCache
from app.infrastructure.security_reference import OpenFigiProvider
from app.modules.assets import wiring as assets_wiring
from app.modules.portfolios.domain import (
    DailySeriesBuilder,
    DailySnapshotBuilder,
    PortfolioLedger,
    PortfolioValuator,
)
from app.modules.portfolios.repositories.daily import DailyRepository
from app.modules.portfolios.repositories.imports import ImportRepository
from app.modules.portfolios.repositories.lots import LotRepository
from app.modules.portfolios.repositories.market_cursor import MarketCursorRepository
from app.modules.portfolios.repositories.operations import OperationRepository
from app.modules.portfolios.repositories.portfolios import PortfolioRepository
from app.modules.portfolios.repositories.positions import PositionRepository
from app.modules.portfolios.services.account_metrics import AccountMetricsService
from app.modules.portfolios.services.account_positions import AccountPositionService
from app.modules.portfolios.services.currency_split import CurrencySplitService
from app.modules.portfolios.services.daily_series import (
    DailySeriesWriter,
    SeriesRowsBuilder,
)
from app.modules.portfolios.services.fx import FxMapBuilder, FxRateService
from app.modules.portfolios.services.imports import ImportService
from app.modules.portfolios.services.market_changes import MarketChangeService
from app.modules.portfolios.services.metrics import MetricsService
from app.modules.portfolios.services.operations import OperationService
from app.modules.portfolios.services.portfolios import PortfolioService
from app.modules.portfolios.services.positions import PositionService
from app.modules.portfolios.services.snapshots import SnapshotService
from app.modules.portfolios.services.stored_series import StoredSeriesReader

_SECURITY_REFERENCE_CACHE = TtlCache()


def build_portfolio_valuator() -> PortfolioValuator:
    return PortfolioValuator()


def build_portfolio_ledger() -> PortfolioLedger:
    return PortfolioLedger()


def build_daily_snapshot_builder() -> DailySnapshotBuilder:
    return DailySnapshotBuilder(build_portfolio_ledger())


def build_daily_series_builder() -> DailySeriesBuilder:
    return DailySeriesBuilder()


def build_daily_series_writer(session: Session) -> DailySeriesWriter:
    """Writes the chart series next to the daily rows (ADR-0025): reads the stored
    closes and rates through the `assets` services, fetches rates through
    `MarketDataService` before the portfolio is locked."""
    return DailySeriesWriter(
        DailyRepository(session),
        OperationRepository(session),
        SeriesRowsBuilder(
            build_daily_series_builder(),
            assets_wiring.build_price_service(session),
            assets_wiring.build_fx_rate_service(session),
        ),
        assets_wiring.build_market_data_service(session),
    )


def build_fx_map_builder(session: Session) -> FxMapBuilder:
    return FxMapBuilder(
        assets_wiring.build_currency_service(session),
        assets_wiring.build_fx_rate_service(session),
    )


def build_fx_rate_service(session: Session) -> FxRateService:
    return FxRateService(
        assets_wiring.build_currency_service(session), build_fx_map_builder(session)
    )


def build_snapshot_service(session: Session) -> SnapshotService:
    return SnapshotService(
        PortfolioRepository(session),
        DailyRepository(session),
        OperationRepository(session),
        assets_wiring.build_price_service(session),
        assets_wiring.build_market_data_service(session),
        build_daily_snapshot_builder(),
        build_daily_series_writer(session),
    )


def build_market_change_service(session: Session) -> MarketChangeService:
    """Turns the manual price and rate corrections `assets` logged into stale marks
    on the portfolios they reach (ADR-0016 item 4); reads the log only through
    `assets`' own service (ADR-0006)."""
    return MarketChangeService(
        MarketCursorRepository(session),
        PortfolioRepository(session),
        OperationRepository(session),
        assets_wiring.build_price_change_service(session),
    )


def build_portfolio_service(session: Session) -> PortfolioService:
    return PortfolioService(
        PortfolioRepository(session),
        assets_wiring.build_currency_service(session),
        build_portfolio_valuator(),
        build_fx_map_builder(session),
        build_snapshot_service(session),
        LotRepository(session),
    )


def build_position_service(session: Session) -> PositionService:
    return PositionService(
        build_portfolio_service(session),
        PositionRepository(session),
        build_portfolio_valuator(),
        build_fx_map_builder(session),
    )


def build_operation_service(session: Session) -> OperationService:
    return OperationService(
        PortfolioRepository(session),
        PositionRepository(session),
        OperationRepository(session),
        assets_wiring.build_asset_service(session),
        build_portfolio_ledger(),
        LotRepository(session),
    )


def build_import_parsers() -> tuple[ImportParser, ...]:
    """The registry of import sources: a new bank is a new adapter listed here
    (`ImportService` picks the first parser whose `sniff` accepts the file)."""
    return (XtbParser(), BosParser())


def build_security_reference_provider() -> SecurityReferenceProvider:
    return OpenFigiProvider(_SECURITY_REFERENCE_CACHE)


def build_import_service(session: Session) -> ImportService:
    return ImportService(
        ImportRepository(session),
        build_operation_service(session),
        assets_wiring.build_asset_service(session),
        build_portfolio_service(session),
        build_import_parsers(),
        build_security_reference_provider(),
    )


def build_stored_series_reader(session: Session) -> StoredSeriesReader:
    """Reads the charts' vectors from the stored daily rows (ADR-0025): the rows
    through `DailyRepository`, today's point from the latest stored quotes and
    rates through the `assets` services - never from the provider."""
    return StoredSeriesReader(
        DailyRepository(session),
        OperationRepository(session),
        assets_wiring.build_price_service(session),
        assets_wiring.build_fx_rate_service(session),
        build_market_change_service(session),
    )


def build_metrics_service(session: Session) -> MetricsService:
    """Stored prices and rates (DEC-01) through the `assets` services; the provider
    only through `MarketDataService`, for a backfill or a stale current value (DEC-03,
    DEC-14). Resolves benchmark assets through `AssetService`, never its repository
    directly (ADR-0006)."""
    return MetricsService(
        OperationRepository(session),
        assets_wiring.build_market_data_service(session),
        assets_wiring.build_price_service(session),
        assets_wiring.build_fx_rate_service(session),
        asset_service=assets_wiring.build_asset_service(session),
        portfolio_repo=PortfolioRepository(session),
        reader=build_stored_series_reader(session),
    )


def build_account_metrics_service(session: Session) -> AccountMetricsService:
    """The account's vectors: the portfolios' own calculation, summed in the user's
    currency (DEC-01, DEC-05); the same stored prices and rates as `MetricsService`."""
    return AccountMetricsService(
        OperationRepository(session),
        assets_wiring.build_currency_service(session),
        assets_wiring.build_market_data_service(session),
        assets_wiring.build_price_service(session),
        assets_wiring.build_fx_rate_service(session),
        portfolio_repo=PortfolioRepository(session),
        reader=build_stored_series_reader(session),
    )


def build_currency_split_service(session: Session) -> CurrencySplitService:
    """The currency split of the holdings, valued by `PositionService` (current
    prices and rates) and converted to the account currency at the current rate."""
    return CurrencySplitService(
        PortfolioRepository(session),
        build_position_service(session),
        assets_wiring.build_currency_service(session),
        build_fx_rate_service(session),
    )


def build_account_position_service(session: Session) -> AccountPositionService:
    """The account's merged positions: every portfolio valued like
    `PositionService` does and converted to the account currency at the current
    rate; reads currencies once and builds the rate map once."""
    return AccountPositionService(
        PortfolioRepository(session),
        LotRepository(session),
        build_portfolio_valuator(),
        build_fx_map_builder(session),
        assets_wiring.build_currency_service(session),
    )

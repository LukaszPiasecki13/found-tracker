from unittest.mock import MagicMock

from app.modules.assets.services import (
    AssetService,
    CurrencyService,
    FxRateService,
    MarketDataService,
    PriceService,
)
from app.modules.portfolios import wiring
from app.modules.portfolios.domain import (
    DailySeriesBuilder,
    DailySnapshotBuilder,
    PortfolioLedger,
    PortfolioValuator,
)
from app.modules.portfolios.services import (
    FxMapBuilder,
    MetricsService,
    OperationService,
    PortfolioService,
    PositionService,
)
from app.modules.portfolios.services.account_positions import AccountPositionService
from app.modules.portfolios.services.daily_series import (
    DailySeriesWriter,
    SeriesRowsBuilder,
)
from app.modules.portfolios.services.imports import ImportService
from app.modules.portfolios.services.market_changes import MarketChangeService
from app.modules.portfolios.services.snapshots import SnapshotService
from app.modules.portfolios.services.stored_series import StoredSeriesReader


def test_builders_assemble_every_service_on_one_session() -> None:
    session = MagicMock()

    portfolios = wiring.build_portfolio_service(session)
    positions = wiring.build_position_service(session)
    operations = wiring.build_operation_service(session)
    metrics = wiring.build_metrics_service(session)

    assert isinstance(portfolios, PortfolioService)
    assert isinstance(positions, PositionService)
    assert isinstance(operations, OperationService)
    assert isinstance(metrics, MetricsService)
    # Every repository in the graph shares the request session (ADR-0001).
    assert portfolios._repo.session is session
    assert isinstance(portfolios._currencies, CurrencyService)
    assert isinstance(portfolios._fx, FxMapBuilder)
    assert isinstance(positions._fx, FxMapBuilder)
    assert positions._repo.session is session
    assert operations._portfolio_repo.session is session
    assert operations._position_repo.session is session
    assert operations._operation_repo.session is session
    assert isinstance(operations._assets, AssetService)
    assert operations._assets._repo.session is session
    assert metrics._operation_repo.session is session
    assert isinstance(metrics._market_data, MarketDataService)
    assert isinstance(metrics._prices, PriceService)
    assert isinstance(metrics._fx_rates, FxRateService)


def test_account_position_service_is_assembled_on_the_session() -> None:
    session = MagicMock()

    service = wiring.build_account_position_service(session)

    assert isinstance(service, AccountPositionService)
    assert service._portfolios.session is session
    assert service._lots.session is session
    assert isinstance(service._valuator, PortfolioValuator)
    assert isinstance(service._fx, FxMapBuilder)
    assert isinstance(service._currencies, CurrencyService)


def test_domain_components_are_built_and_injected() -> None:
    session = MagicMock()

    assert isinstance(wiring.build_portfolio_ledger(), PortfolioLedger)
    assert isinstance(wiring.build_portfolio_valuator(), PortfolioValuator)
    assert isinstance(wiring.build_operation_service(session)._ledger, PortfolioLedger)
    assert isinstance(
        wiring.build_portfolio_service(session)._valuator, PortfolioValuator
    )


def test_import_service_is_assembled_with_the_parser_registry() -> None:
    session = MagicMock()

    imports = wiring.build_import_service(session)

    assert isinstance(imports, ImportService)
    assert imports._imports.session is session
    assert isinstance(imports._operations, OperationService)
    assert isinstance(imports._assets, AssetService)
    assert isinstance(imports._portfolios, PortfolioService)
    parsers = imports._preparer._parsers
    assert [parser.parser_id for parser in parsers] == ["xtb", "bos"]
    assert [p.parser_id for p in wiring.build_import_parsers()] == ["xtb", "bos"]


def test_the_return_is_computed_by_a_snapshot_service_on_the_request_session() -> None:
    session = MagicMock()

    snapshots = wiring.build_portfolio_service(session)._snapshots

    assert isinstance(snapshots, SnapshotService)
    assert snapshots._portfolios.session is session
    assert snapshots._daily.session is session
    assert snapshots._operations.session is session
    assert isinstance(snapshots._prices, PriceService)
    assert isinstance(snapshots._market_data, MarketDataService)
    assert isinstance(snapshots._builder, DailySnapshotBuilder)
    assert isinstance(snapshots._builder._ledger, PortfolioLedger)
    series = snapshots._series
    assert isinstance(series, DailySeriesWriter)
    assert series._daily.session is session
    assert series._operations.session is session
    assert isinstance(series._rows, SeriesRowsBuilder)
    assert isinstance(series._rows._builder, DailySeriesBuilder)
    assert isinstance(series._rows._prices, PriceService)
    assert isinstance(series._market_data, MarketDataService)


def test_the_vector_services_read_stored_rows_through_one_reader_graph() -> None:
    session = MagicMock()

    metrics = wiring.build_metrics_service(session)
    account = wiring.build_account_metrics_service(session)

    for service in (metrics, account):
        assert isinstance(service._reader, StoredSeriesReader)
        assert service._portfolio_repo is not None
        assert service._portfolio_repo.session is session
        reader = service._reader
        assert reader._daily.session is session
        assert reader._operations.session is session
        assert isinstance(reader._prices, PriceService)
        assert isinstance(reader._changes, MarketChangeService)
        assert reader._changes._cursor.session is session
        assert reader._changes._portfolios.session is session
        assert reader._changes._operations.session is session
        assert reader._changes._changes._changes.session is session


def test_the_market_change_service_is_built_on_the_session() -> None:
    session = MagicMock()

    service = wiring.build_market_change_service(session)

    assert isinstance(service, MarketChangeService)
    assert service._cursor.session is session

from unittest.mock import MagicMock

from app.infrastructure.market_data import YahooFinanceProvider
from app.infrastructure.market_data.nbp import NbpFxProvider
from app.modules.assets import wiring
from app.modules.assets.services import (
    AssetClassService,
    AssetService,
    CurrencyService,
    FxRateService,
    MarketDataService,
    PriceChangeService,
    PriceService,
)

# The root conftest replaces `wiring.build_fx_sources` for every test (no NBP
# traffic); this is the real one.
_real_build_fx_sources = wiring.build_fx_sources


def test_builders_assemble_every_service_on_one_session() -> None:
    session = MagicMock()

    asset_service = wiring.build_asset_service(session)

    assert isinstance(asset_service, AssetService)
    assert isinstance(wiring.build_asset_class_service(session), AssetClassService)
    assert isinstance(wiring.build_currency_service(session), CurrencyService)
    assert isinstance(wiring.build_market_data_service(session), MarketDataService)
    assert isinstance(wiring.build_price_service(session), PriceService)
    assert isinstance(wiring.build_fx_rate_service(session), FxRateService)
    assert isinstance(wiring.build_price_change_service(session), PriceChangeService)
    # Every repository in the graph shares the request session (ADR-0001).
    assert asset_service._repo.session is session
    assert asset_service._asset_classes._repo.session is session
    assert asset_service._currencies._repo.session is session
    assert asset_service._market_data._asset_repo.session is session
    assert asset_service._market_data._currency_repo.session is session
    assert asset_service._prices._prices.session is session
    assert asset_service._prices._assets.session is session
    assert asset_service._prices._changes.session is session
    assert asset_service._market_data._prices._prices.session is session
    assert asset_service._market_data._fx_rates._rates.session is session
    assert asset_service._market_data._fx_rates._currencies.session is session
    assert asset_service._currencies._fx_rates._rates.session is session
    assert asset_service._currencies._fx_rates._changes.session is session


def test_production_provider_is_yahoo_finance() -> None:
    assert isinstance(wiring.build_market_data_provider(), YahooFinanceProvider)


def test_exchange_rates_come_from_nbp_first_then_the_market_data_provider() -> None:
    provider = wiring.build_market_data_provider()

    sources = _real_build_fx_sources(provider)

    assert [name for name, _ in sources] == ["nbp", "yahoo"]
    assert isinstance(sources[0][1], NbpFxProvider)
    assert sources[1][1] is provider

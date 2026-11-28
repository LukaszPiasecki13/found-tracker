"""FastAPI adapter for assets: exposes `wiring.py` builders as request-session
dependencies (ADR-0002)."""

from fastapi import BackgroundTasks, Depends

from app.core.dependencies import provide
from app.core.utils import utc_today
from app.modules.assets import entrypoints
from app.modules.assets.services.job_runs import DailyRefreshService
from app.modules.assets.wiring import (
    build_asset_class_service,
    build_asset_service,
    build_bond_data_service,
    build_bond_pricing_service,
    build_currency_service,
    build_daily_refresh_service,
    build_fx_rate_service,
    build_market_data_service,
    build_price_service,
)

get_asset_class_service = provide(build_asset_class_service)
get_currency_service = provide(build_currency_service)
get_asset_service = provide(build_asset_service)
get_market_data_service = provide(build_market_data_service)
get_price_service = provide(build_price_service)
get_fx_rate_service = provide(build_fx_rate_service)
get_daily_refresh_service = provide(build_daily_refresh_service)
get_bond_data_service = provide(build_bond_data_service)
get_bond_pricing_service = provide(build_bond_pricing_service)


def start_daily_refresh(
    background_tasks: BackgroundTasks,
    daily_refresh: DailyRefreshService = Depends(get_daily_refresh_service),
) -> None:
    """The first request of a UTC day starts the day's market-data refresh in
    the background (ADR-0017); every later one finds the day claimed. Add it to
    a read endpoint as `dependencies=[Depends(start_daily_refresh)]`."""
    if daily_refresh.claim(utc_today()):
        background_tasks.add_task(entrypoints.daily_refresh)

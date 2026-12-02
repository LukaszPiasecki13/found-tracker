"""FastAPI adapter for portfolios: exposes `wiring.py` builders as request-session
dependencies (ADR-0002), and the triggers of the background jobs a request
starts but never waits for (ADR-0017, ADR-0024)."""

from fastapi import BackgroundTasks, Depends

from app.core.dependencies import provide
from app.core.utils import utc_today
from app.modules.assets.dependencies import get_daily_refresh_service
from app.modules.assets.services.job_runs import DailyRefreshService
from app.modules.core_data.models.user import User
from app.modules.portfolios import entrypoints
from app.modules.portfolios.wiring import (
    build_account_metrics_service,
    build_account_position_service,
    build_currency_split_service,
    build_fx_rate_service,
    build_import_service,
    build_metrics_service,
    build_operation_service,
    build_portfolio_service,
    build_position_service,
)
from app.modules.security.dependencies import get_current_user

get_portfolio_service = provide(build_portfolio_service)
get_position_service = provide(build_position_service)
get_operation_service = provide(build_operation_service)
get_metrics_service = provide(build_metrics_service)
get_account_metrics_service = provide(build_account_metrics_service)
get_account_position_service = provide(build_account_position_service)
get_currency_split_service = provide(build_currency_split_service)
get_fx_rate_service = provide(build_fx_rate_service)
get_import_service = provide(build_import_service)


def start_daily_refresh(
    background_tasks: BackgroundTasks,
    daily_refresh: DailyRefreshService = Depends(get_daily_refresh_service),
) -> None:
    """The first request of a UTC day starts the day's refresh in the background:
    market data, then the daily rows of every portfolio (ADR-0017, ADR-0024);
    every later one finds the day claimed. Add it to a read endpoint as
    `dependencies=[Depends(start_daily_refresh)]`."""
    if daily_refresh.claim(utc_today()):
        background_tasks.add_task(entrypoints.daily_refresh)


def schedule_snapshot_refresh(
    background_tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
) -> None:
    """After the response, rebuild the caller's stale daily rows (ADR-0024) - on
    a write that marks a portfolio stale. The task runs once the endpoint has
    committed; it is a no-op when every row is current."""
    background_tasks.add_task(entrypoints.refresh_snapshots, user.id)

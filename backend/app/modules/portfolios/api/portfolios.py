"""Portfolio API endpoints: CRUD and the valued views.

`{portfolio_id:int}` only matches digits, so `/portfolios/positions`,
`/portfolios/operations` and `/portfolios/portfolio-vectors` can never be
captured by it, whatever the router include order.
"""

from fastapi import APIRouter, BackgroundTasks, Depends

from app.modules.core_data.models.user import User
from app.modules.portfolios import entrypoints
from app.modules.portfolios.dependencies import (
    get_portfolio_service,
    start_daily_refresh,
)
from app.modules.portfolios.schemas.portfolios import (
    PortfolioCreateRequest,
    PortfolioDetailResponse,
    PortfolioListQuery,
    PortfolioResponse,
    PortfolioSummaryResponse,
    PortfolioUpdateRequest,
)
from app.modules.portfolios.services.portfolios import PortfolioService
from app.modules.security.dependencies import get_current_user

router = APIRouter(
    prefix="/portfolios",
    tags=["portfolios"],
    dependencies=[Depends(get_current_user)],
)


@router.get(
    "/",
    response_model=list[PortfolioSummaryResponse],
    dependencies=[Depends(start_daily_refresh)],
)
def list_portfolios(
    background_tasks: BackgroundTasks,
    query: PortfolioListQuery = Depends(),
    user: User = Depends(get_current_user),
    service: PortfolioService = Depends(get_portfolio_service),
):
    """The valued portfolios, from the stored prices only. A return still waiting
    for a price history (`return_pending`) schedules the rebuild that fetches it
    (ADR-0024); the first request of a day starts the day's refresh."""
    summaries = service.list_summaries(user.id, name=query.name)
    if any(summary.return_pending for summary in summaries):
        background_tasks.add_task(entrypoints.refresh_snapshots, user.id)
    return summaries


@router.post("/", response_model=PortfolioResponse, status_code=201)
def create_portfolio(
    data: PortfolioCreateRequest,
    user: User = Depends(get_current_user),
    service: PortfolioService = Depends(get_portfolio_service),
):
    return service.create(data, owner_id=user.id)


@router.get("/{portfolio_id:int}", response_model=PortfolioDetailResponse)
def get_portfolio(
    portfolio_id: int,
    background_tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
    service: PortfolioService = Depends(get_portfolio_service),
):
    """One valued portfolio; schedules the rebuild like the list does."""
    detail = service.get_detail(portfolio_id, owner_id=user.id)
    if detail.return_pending:
        background_tasks.add_task(entrypoints.refresh_snapshots, user.id)
    return detail


@router.put("/{portfolio_id:int}", response_model=PortfolioResponse)
@router.patch("/{portfolio_id:int}", response_model=PortfolioResponse)
def update_portfolio(
    portfolio_id: int,
    data: PortfolioUpdateRequest,
    user: User = Depends(get_current_user),
    service: PortfolioService = Depends(get_portfolio_service),
):
    return service.update(portfolio_id, data, owner_id=user.id)


@router.delete("/{portfolio_id:int}", status_code=204)
def delete_portfolio(
    portfolio_id: int,
    user: User = Depends(get_current_user),
    service: PortfolioService = Depends(get_portfolio_service),
):
    service.delete(portfolio_id, owner_id=user.id)

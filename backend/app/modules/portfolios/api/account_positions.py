"""Account-wide positions API endpoint: one row per asset over all portfolios."""

from fastapi import APIRouter, Depends

from app.modules.core_data.models.user import User
from app.modules.portfolios.dependencies import (
    get_account_position_service,
    start_daily_refresh,
)
from app.modules.portfolios.schemas.account_positions import AccountPositionsResponse
from app.modules.portfolios.services.account_positions import AccountPositionService
from app.modules.security.dependencies import get_current_user

router = APIRouter(
    prefix="/portfolios",
    tags=["portfolios"],
    dependencies=[Depends(get_current_user)],
)


@router.get(
    "/account-positions",
    response_model=AccountPositionsResponse,
    dependencies=[Depends(start_daily_refresh)],
)
def account_positions(
    user: User = Depends(get_current_user),
    service: AccountPositionService = Depends(get_account_position_service),
):
    """All the user's portfolios merged per asset, in the user's base currency, at the
    stored prices and rates. A currency without a rate fails the whole view with
    `RATE_MISSING`. The first request of a day also starts the day's market-data
    refresh in the background (ADR-0017)."""
    return service.account_positions(user.id, user.base_currency_id)

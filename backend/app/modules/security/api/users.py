"""Account endpoints: sign-up and the signed-in user.

They live in `security` (not in `core_data`, which owns the accounts) because
they need `get_current_user` and the sign-up gate: `security` already depends on
`core_data`, so the reverse import would close a cycle between the modules."""

from fastapi import APIRouter, Depends, Request

from app.core.rate_limit import limiter
from app.modules.core_data.dependencies import get_user_service
from app.modules.core_data.models.user import User
from app.modules.core_data.schemas.users import (
    UserCreateRequest,
    UserResponse,
    UserUpdateRequest,
)
from app.modules.core_data.services.users import UserService
from app.modules.security.constants import (
    ACCOUNT_UPDATE_RATE_LIMIT,
    REGISTER_RATE_LIMIT,
)
from app.modules.security.dependencies import (
    get_current_user,
    require_registration_enabled,
)

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post(
    "/register",
    response_model=UserResponse,
    status_code=201,
    dependencies=[Depends(require_registration_enabled)],
)
@router.post(
    "/register/",
    response_model=UserResponse,
    status_code=201,
    dependencies=[Depends(require_registration_enabled)],
)
@limiter.limit(REGISTER_RATE_LIMIT)
def register(
    request: Request,
    data: UserCreateRequest,
    service: UserService = Depends(get_user_service),
):
    return service.register(data)


@router.get("/me", response_model=UserResponse)
@router.get("/users/me/", response_model=UserResponse)
def current_user(user: User = Depends(get_current_user)):
    return user


@router.patch("/me", response_model=UserResponse)
@limiter.limit(ACCOUNT_UPDATE_RATE_LIMIT)
def update_current_user(
    request: Request,
    data: UserUpdateRequest,
    user: User = Depends(get_current_user),
    service: UserService = Depends(get_user_service),
):
    return service.update_base_currency(user.id, data.base_currency_id)

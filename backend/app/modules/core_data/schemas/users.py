"""Pydantic schemas for users."""

from pydantic import BaseModel, ConfigDict, EmailStr, Field, StrictInt


class UserCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: EmailStr
    password: str = Field(min_length=8)


class UserUpdateRequest(BaseModel):
    """Self-service account change: today only the account currency.

    `StrictInt` keeps `true`, `"2"` and `2.0` from being coerced into an id, and
    the upper bound is the `BIGINT` column's, so an oversized id is a 422, not a
    database error."""

    model_config = ConfigDict(extra="forbid")

    base_currency_id: StrictInt = Field(gt=0, le=2**63 - 1)


class UserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    is_active: bool
    base_currency_id: int | None

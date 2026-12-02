"""User management service."""

from sqlalchemy.exc import IntegrityError

from app.core.errors import BadRequestError, ConflictError
from app.core.passwords import (
    hash_password,
    validate_password_length,
)
from app.modules.core_data.models.user import User
from app.modules.core_data.repositories.users import UserRepository
from app.modules.core_data.schemas.users import UserCreateRequest


def _email_taken() -> ConflictError:
    return ConflictError("Email already registered", code="EMAIL_ALREADY_REGISTERED")


class UserService:
    """Service for user account operations."""

    def __init__(self, repository: UserRepository) -> None:
        self._repo = repository

    @staticmethod
    def _normalize_email(email: str) -> str:
        return email.strip().lower()

    def register(self, data: UserCreateRequest) -> User:
        """Create an account; the e-mail must be unique."""
        email = self._normalize_email(data.email)
        validate_password_length(data.password)
        password_hash = hash_password(data.password)
        try:
            with self._repo.transaction():
                if self._repo.find_by_email(email):
                    raise _email_taken()
                return self._repo.create(email=email, password_hash=password_hash)
        except IntegrityError as err:
            # A concurrent sign-up with the same e-mail won the unique index.
            raise _email_taken() from err

    def find_by_id(self, user_id: int) -> User | None:
        """Look up a user by ID, returning None instead of raising."""
        return self._repo.find_by_id(user_id)

    def find_by_email(self, email: str) -> User | None:
        """Look up a user by e-mail (normalized the same way as on register)."""
        return self._repo.find_by_email(self._normalize_email(email))

    def update_base_currency(self, user_id: int, base_currency_id: int) -> User:
        """Set the currency the account is shown in.

        `core_data` cannot ask `assets` whether the currency exists (that would
        reverse the module dependency), so the foreign key on
        `users.base_currency_id` answers: an unknown id fails the flush."""
        try:
            with self._repo.transaction():
                user = self._repo.get_by_id(user_id)
                return self._repo.set_base_currency(user, base_currency_id)
        except IntegrityError as err:
            raise BadRequestError(
                "Currency does not exist", code="CURRENCY_NOT_FOUND"
            ) from err

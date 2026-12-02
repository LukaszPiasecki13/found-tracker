"""Constants of the `security` module."""

TOKEN_TYPE_ACCESS = "access"
TOKEN_TYPE_REFRESH = "refresh"

# Per client IP (see `core/rate_limit.py`).
LOGIN_RATE_LIMIT = "5/minute"
REFRESH_RATE_LIMIT = "10/minute"
REGISTER_RATE_LIMIT = "5/minute"
ACCOUNT_UPDATE_RATE_LIMIT = "10/minute"

# A refresh token is a short JWT; anything longer is refused before it is decoded.
MAX_REFRESH_TOKEN_LENGTH = 1024

"""Port for external security-reference lookups (ISIN to exchange listing)."""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True, slots=True)
class SecurityReferenceQuery:
    """ISIN lookup constrained by the currency shown on the trade."""

    isin: str
    currency: str


@dataclass(frozen=True, slots=True)
class SecurityListing:
    """One exchange listing returned by a reference-data provider."""

    ticker: str
    name: str
    exchange_code: str
    security_type: str


@dataclass(frozen=True, slots=True)
class ResolvedSecurityReference:
    """Validated metadata to store on a newly imported asset."""

    name: str
    currency: str
    exchange: str | None
    mic: str | None
    country: str | None
    asset_type: str


class SecurityReferenceProvider(Protocol):
    """Lookup contract used by import preparation, independent of the provider."""

    def find_many(
        self, queries: Sequence[SecurityReferenceQuery]
    ) -> dict[SecurityReferenceQuery, tuple[SecurityListing, ...]]:
        """Return provider matches for each ISIN/currency pair; absent means none."""
        ...


class SecurityReferenceUnavailableError(Exception):
    """The reference-data provider failed or returned an invalid response."""

    def __init__(self) -> None:
        super().__init__("Security reference provider is unavailable")

"""Resolve BOŚ ISINs to listings on exchanges supported by the broker."""

from dataclasses import dataclass

from app.core.security_reference import (
    ResolvedSecurityReference,
    SecurityListing,
    SecurityReferenceQuery,
)
from app.modules.portfolios.services.import_mapping import app_ticker


@dataclass(frozen=True, slots=True)
class _BossaMarket:
    ticker_hint: str
    name: str
    mic: str | None
    country: str
    currencies: frozenset[str]


@dataclass(frozen=True, slots=True)
class BossaAssetResolution:
    ticker: str | None
    exchange_hint: str | None
    reference: ResolvedSecurityReference | None
    message: str | None


_US_CURRENCIES = frozenset({"USD"})
_EUROPEAN_CURRENCIES = frozenset({"EUR", "USD"})
_MARKETS: dict[str, _BossaMarket] = {
    "UA": _BossaMarket("US", "NYSE American", "XASE", "US", _US_CURRENCIES),
    "UN": _BossaMarket("US", "NYSE", "XNYS", "US", _US_CURRENCIES),
    "UW": _BossaMarket("US", "NASDAQ", "XNAS", "US", _US_CURRENCIES),
    "UQ": _BossaMarket("US", "NASDAQ", "XNAS", "US", _US_CURRENCIES),
    "UR": _BossaMarket("US", "NASDAQ", "XNAS", "US", _US_CURRENCIES),
    "LN": _BossaMarket(
        "L",
        "London Stock Exchange",
        "XLON",
        "GB",
        frozenset({"EUR", "GBP", "USD"}),
    ),
    "GY": _BossaMarket("DE", "Xetra", "XETR", "DE", _EUROPEAN_CURRENCIES),
    "GR": _BossaMarket("DE", "Germany", None, "DE", _EUROPEAN_CURRENCIES),
    "NA": _BossaMarket("AS", "Euronext Amsterdam", "XAMS", "NL", _EUROPEAN_CURRENCIES),
    "BB": _BossaMarket("BR", "Euronext Brussels", "XBRU", "BE", _EUROPEAN_CURRENCIES),
    "FP": _BossaMarket("PA", "Euronext Paris", "XPAR", "FR", _EUROPEAN_CURRENCIES),
    "CT": _BossaMarket(
        "TO", "Toronto Stock Exchange", "XTSE", "CA", frozenset({"CAD"})
    ),
    "SE": _BossaMarket(
        "SW",
        "SIX Swiss Exchange",
        "XSWX",
        "CH",
        frozenset({"CHF", "EUR", "USD"}),
    ),
    "PW": _BossaMarket("PL", "Warsaw Stock Exchange", "XWAR", "PL", frozenset({"PLN"})),
}

# These are listings already established for BOŚ instruments: OpenFIGI can
# return the same ISIN on more than one supported exchange.
_PREFERRED_EXCHANGES: dict[SecurityReferenceQuery, frozenset[str]] = {
    SecurityReferenceQuery("LU1135865084", "USD"): frozenset({"LN"}),
    SecurityReferenceQuery("IE00B5BMR087", "EUR"): frozenset({"GR", "GY"}),
    SecurityReferenceQuery("LU1829221024", "EUR"): frozenset({"GR", "GY"}),
    SecurityReferenceQuery("LU1681038326", "USD"): frozenset({"LN"}),
    SecurityReferenceQuery("IE00BFM6TC58", "USD"): frozenset({"LN"}),
}

_US_EXCHANGES = frozenset({"UA", "UN", "UW", "UQ", "UR"})


def resolve_bossa_listing(
    query: SecurityReferenceQuery, listings: tuple[SecurityListing, ...]
) -> BossaAssetResolution:
    candidates = _supported_candidates(query, listings)
    preferred = _PREFERRED_EXCHANGES.get(query)
    if preferred is not None:
        candidates = [
            listing for listing in candidates if listing.exchange_code in preferred
        ]

    by_app_ticker: dict[str, list[tuple[SecurityListing, str]]] = {}
    for listing in candidates:
        market = _MARKETS[listing.exchange_code]
        source_ticker = (
            listing.ticker
            if market.ticker_hint == "US"
            else f"{listing.ticker}.{market.ticker_hint}"
        )
        ticker = app_ticker(source_ticker, market.ticker_hint)
        by_app_ticker.setdefault(ticker, []).append((listing, source_ticker))

    if not by_app_ticker:
        return BossaAssetResolution(
            None,
            None,
            None,
            f"No BOŚ-supported listing found for ISIN '{query.isin}' "
            f"in {query.currency}",
        )
    if len(by_app_ticker) > 1:
        tickers = ", ".join(sorted(by_app_ticker))
        return BossaAssetResolution(
            None,
            None,
            None,
            f"Multiple Bossa-supported listings for ISIN '{query.isin}' "
            f"in {query.currency}: {tickers}. Add the correct asset before importing.",
        )

    _, matches = next(iter(by_app_ticker.items()))
    listings_for_ticker = [listing for listing, _ in matches]
    reference = _reference(query, listings_for_ticker)
    listing, source_ticker = matches[0]
    hint = _MARKETS[listing.exchange_code].ticker_hint
    return BossaAssetResolution(source_ticker, hint, reference, None)


def _supported_candidates(
    query: SecurityReferenceQuery, listings: tuple[SecurityListing, ...]
) -> list[SecurityListing]:
    candidates = [
        listing
        for listing in listings
        if listing.exchange_code in _MARKETS
        and query.currency in _MARKETS[listing.exchange_code].currencies
    ]
    if query.isin.startswith("US"):
        candidates = [
            listing for listing in candidates if listing.exchange_code in _US_EXCHANGES
        ]
    elif query.isin.startswith("PL"):
        candidates = [
            listing for listing in candidates if listing.exchange_code == "PW"
        ]
    return list(
        {
            (listing.ticker, listing.exchange_code): listing for listing in candidates
        }.values()
    )


def _reference(
    query: SecurityReferenceQuery, listings: list[SecurityListing]
) -> ResolvedSecurityReference:
    first = listings[0]
    markets = {_MARKETS[listing.exchange_code] for listing in listings}
    market = _MARKETS[first.exchange_code]
    if len(markets) > 1:
        market_name = (
            "Germany" if all(item.ticker_hint == "DE" for item in markets) else None
        )
        mic = None
        country = (
            market.country
            if all(item.country == market.country for item in markets)
            else None
        )
    else:
        market_name = market.name
        mic = market.mic
        country = market.country
    return ResolvedSecurityReference(
        name=first.name or first.ticker,
        currency=query.currency,
        exchange=market_name,
        mic=mic,
        country=country,
        asset_type=_asset_type(first.security_type),
    )


def _asset_type(security_type: str) -> str:
    normalized = security_type.upper()
    if any(token in normalized for token in ("ETF", "ETP", "ETN")):
        return "etf"
    if "BOND" in normalized:
        return "bond"
    return "stock"

"""OpenFIGI adapter for the shared security-reference port."""

import json
import re
from collections.abc import Sequence
from typing import cast
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from app.core.security_reference import (
    SecurityListing,
    SecurityReferenceQuery,
    SecurityReferenceUnavailableError,
)
from app.infrastructure.market_data.cache import TtlCache

_URL = "https://api.openfigi.com/v3/mapping"
_TIMEOUT_SECONDS = 10
_MAX_JOBS_PER_REQUEST = 10
_CACHE_TTL_SECONDS = 24 * 60 * 60
_TICKER_PATTERN = re.compile(r"^[A-Z0-9.^_-]{1,20}$")


class OpenFigiProvider:
    """Maps ISIN/currency pairs using OpenFIGI; successful answers may be cached."""

    def __init__(self, cache: TtlCache | None = None) -> None:
        self._cache = cache

    def find_many(
        self, queries: Sequence[SecurityReferenceQuery]
    ) -> dict[SecurityReferenceQuery, tuple[SecurityListing, ...]]:
        unique_queries = list(dict.fromkeys(queries))
        results: dict[SecurityReferenceQuery, tuple[SecurityListing, ...]] = {}
        uncached: list[SecurityReferenceQuery] = []
        for query in unique_queries:
            if self._cache is None:
                uncached.append(query)
                continue
            hit, cached = self._cache.get(query, _CACHE_TTL_SECONDS)
            if hit:
                results[query] = cast(tuple[SecurityListing, ...], cached)
            else:
                uncached.append(query)

        for offset in range(0, len(uncached), _MAX_JOBS_PER_REQUEST):
            batch = uncached[offset : offset + _MAX_JOBS_PER_REQUEST]
            loaded = _fetch_batch(batch)
            results.update(loaded)
            if self._cache is not None:
                for query, listings in loaded.items():
                    self._cache.put(query, listings)

        return results


def _fetch_batch(
    queries: Sequence[SecurityReferenceQuery],
) -> dict[SecurityReferenceQuery, tuple[SecurityListing, ...]]:
    body = [
        {"idType": "ID_ISIN", "idValue": query.isin, "currency": query.currency}
        for query in queries
    ]
    request = Request(
        _URL,
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Accept": "application/json",
            "Content-Type": "application/json",
            "User-Agent": "found-tracker",
        },
        method="POST",
    )
    try:
        with urlopen(request, timeout=_TIMEOUT_SECONDS) as response:
            payload = json.loads(response.read())
    except (HTTPError, URLError, TimeoutError, OSError, UnicodeDecodeError) as exc:
        raise SecurityReferenceUnavailableError from exc
    except json.JSONDecodeError as exc:
        raise SecurityReferenceUnavailableError from exc
    return _parse_response(payload, queries)


def _parse_response(
    payload: object, queries: Sequence[SecurityReferenceQuery]
) -> dict[SecurityReferenceQuery, tuple[SecurityListing, ...]]:
    if not isinstance(payload, list) or len(payload) != len(queries):
        raise SecurityReferenceUnavailableError

    results: dict[SecurityReferenceQuery, tuple[SecurityListing, ...]] = {}
    for query, result in zip(queries, payload, strict=True):
        if not isinstance(result, dict):
            raise SecurityReferenceUnavailableError
        if "error" in result:
            results[query] = ()
            continue
        data = result.get("data")
        if data is None:
            results[query] = ()
            continue
        if not isinstance(data, list):
            raise SecurityReferenceUnavailableError
        results[query] = tuple(_listing(item) for item in data)
    return results


def _listing(value: object) -> SecurityListing:
    if not isinstance(value, dict):
        raise SecurityReferenceUnavailableError
    ticker = value.get("ticker")
    exchange_code = value.get("exchCode")
    name = value.get("name", "")
    security_type = value.get("securityType", "")
    if (
        not isinstance(ticker, str)
        or not _TICKER_PATTERN.fullmatch(ticker.strip().upper())
        or not isinstance(exchange_code, str)
        or not exchange_code.strip()
        or not isinstance(name, str)
        or not isinstance(security_type, str)
    ):
        raise SecurityReferenceUnavailableError
    return SecurityListing(
        ticker=ticker.strip().upper(),
        name=name.strip(),
        exchange_code=exchange_code.strip().upper(),
        security_type=security_type.strip(),
    )

"""NBP adapter (`FxRateProvider` port): the official average exchange rates of
the National Bank of Poland, table A (https://api.nbp.pl).

Free, no key, fast and stable, unlike scraping a market-data site (ADR-0024).
Table A holds the PLN mid rate of about 30 currencies, published once per
working day; a pair of two of them is a cross rate through PLN
(`mid(from) / mid(to)`). A currency outside table A is simply not quoted, so
the caller falls back to another source. One request covers at most 93 days,
so a long history is fetched in windows.
"""

import json
from collections.abc import Callable, Iterable, Sequence
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from http import HTTPStatus
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from app.core.market_data import MarketDataUnavailableError
from app.core.utils import utc_today
from app.infrastructure.market_data.cache import TtlCache

_BASE_URL = "https://api.nbp.pl/api/exchangerates/tables/A"
_TIMEOUT_SECONDS = 10
# The API refuses a range longer than 93 days; stay under it.
_WINDOW_DAYS = 90
_PLN = "PLN"
# The latest table changes once per working day; a window of past days never.
LATEST_TTL_SECONDS = 30 * 60
HISTORY_TTL_SECONDS = 6 * 60 * 60

# `effective day -> currency code -> PLN per one unit` (PLN itself is implied).
type Tables = dict[date, dict[str, Decimal]]


class NbpFxProvider:
    """`FxRateProvider` backed by NBP table A. Every network or format failure
    is raised as `MarketDataUnavailableError`; "no table for these days" (a
    weekend, a holiday) is an empty answer. Without a `cache` nothing is
    reused."""

    def __init__(
        self, cache: TtlCache | None = None, today: Callable[[], date] = utc_today
    ) -> None:
        self._cache = cache
        self._today = today

    def fetch_fx_rate(self, from_code: str, to_code: str) -> Decimal | None:
        return self.fetch_fx_rates([from_code], to_code).get(from_code)

    def fetch_fx_rates(
        self, from_codes: Sequence[str], to_code: str
    ) -> dict[str, Decimal]:
        """The rates of today's table. The latest table of an earlier day (before
        the day's publication, a weekend, a holiday) is not "today's rate": the
        caller stores a current rate under today's date, so the next source - one
        with live quotes - answers instead."""
        tables = self._latest()
        if not tables or max(tables) != self._today():
            return {}
        mids = tables[max(tables)]
        rates: dict[str, Decimal] = {}
        for code in from_codes:
            rate = _cross(mids, code, to_code)
            if rate is not None:
                rates[code] = rate
        return rates

    def fetch_fx_close_history(
        self, from_code: str, to_code: str, start: date, end: date
    ) -> dict[date, Decimal]:
        """The rate of every day with a table in `start <= day < end`."""
        rates: dict[date, Decimal] = {}
        for first, last in _windows(start, end):
            for day, mids in self._range(first, last).items():
                rate = _cross(mids, from_code, to_code)
                if rate is not None and start <= day < end:
                    rates[day] = rate
        return rates

    # --- Requests ---

    def _latest(self) -> Tables:
        return self._load(("nbp", "latest"), LATEST_TTL_SECONDS, f"{_BASE_URL}/")

    def _range(self, first: date, last: date) -> Tables:
        url = f"{_BASE_URL}/{first.isoformat()}/{last.isoformat()}/"
        return self._load(("nbp", first, last), HISTORY_TTL_SECONDS, url)

    def _load(self, key: tuple[object, ...], ttl: float, url: str) -> Tables:
        if self._cache is None:
            return _fetch(url)
        return self._cache.get_or_load(key, ttl, lambda: _fetch(url))


def _windows(start: date, end: date) -> Iterable[tuple[date, date]]:
    """`start..end - 1 day` (both included) in windows the API accepts."""
    first = start
    last_day = end - timedelta(days=1)
    while first <= last_day:
        last = min(last_day, first + timedelta(days=_WINDOW_DAYS - 1))
        yield first, last
        first = last + timedelta(days=1)


def _cross(mids: dict[str, Decimal], from_code: str, to_code: str) -> Decimal | None:
    """Units of `to_code` per one `from_code` through PLN; `None` when either
    currency is not in the table (or is the same one)."""
    if from_code == to_code:
        return None
    source = Decimal(1) if from_code == _PLN else mids.get(from_code)
    target = Decimal(1) if to_code == _PLN else mids.get(to_code)
    if not source or not target:
        return None
    return source / target


def _fetch(url: str) -> Tables:
    request = Request(
        f"{url}?format=json",
        headers={"Accept": "application/json", "User-Agent": "found-tracker"},
    )
    try:
        with urlopen(request, timeout=_TIMEOUT_SECONDS) as response:
            payload = json.loads(response.read(), parse_float=Decimal)
    except HTTPError as exc:
        if exc.code == HTTPStatus.NOT_FOUND:
            return {}  # "Brak danych": no table was published on those days
        raise MarketDataUnavailableError("NBP exchange rates unavailable") from exc
    except (URLError, TimeoutError, ValueError) as exc:
        raise MarketDataUnavailableError("NBP exchange rates unavailable") from exc
    return _parse(payload)


def _parse(payload: object) -> Tables:
    """Table A as `{day: {code: mid}}`; a malformed payload is an outage, a
    malformed single rate is skipped."""
    if not isinstance(payload, list):
        raise MarketDataUnavailableError("Unexpected NBP response")
    tables: Tables = {}
    try:
        for table in payload:
            day = date.fromisoformat(table["effectiveDate"])
            mids: dict[str, Decimal] = {}
            for rate in table["rates"]:
                mid = _decimal(rate.get("mid"))
                code = rate.get("code")
                if isinstance(code, str) and mid is not None and mid > 0:
                    mids[code.upper()] = mid
            tables[day] = mids
    except (KeyError, TypeError, AttributeError, ValueError) as exc:
        raise MarketDataUnavailableError("Unexpected NBP response") from exc
    return tables


def _decimal(value: object) -> Decimal | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        number = Decimal(str(value))
    except InvalidOperation:
        return None
    return number if number.is_finite() else None

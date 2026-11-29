"""`NbpFxProvider` with `urlopen` replaced - never hits the network."""

import io
import json
from collections.abc import Callable
from datetime import date
from decimal import Decimal
from typing import Any
from urllib.error import HTTPError, URLError

import pytest

from app.core.market_data import MarketDataUnavailableError
from app.infrastructure.market_data import nbp
from app.infrastructure.market_data.cache import TtlCache
from app.infrastructure.market_data.nbp import NbpFxProvider


def _table(day: str, **mids: float) -> dict[str, Any]:
    return {
        "table": "A",
        "effectiveDate": day,
        "rates": [
            {"currency": code, "code": code, "mid": mid} for code, mid in mids.items()
        ],
    }


class Responder:
    """Stands in for `urlopen`: maps a URL to a payload or an error."""

    def __init__(self) -> None:
        self.routes: dict[str, Callable[[], Any]] = {}
        self.urls: list[str] = []

    def __call__(self, request: Any, timeout: float) -> io.BytesIO:
        url = request.full_url
        self.urls.append(url)
        for suffix, make in self.routes.items():
            if url.endswith(suffix):
                result = make()
                if isinstance(result, Exception):
                    raise result
                return io.BytesIO(json.dumps(result).encode())
        raise AssertionError(f"unexpected URL {url}")


@pytest.fixture
def responder(monkeypatch: pytest.MonkeyPatch) -> Responder:
    responder = Responder()
    monkeypatch.setattr(nbp, "urlopen", responder)
    return responder


def _http_error(code: int) -> HTTPError:
    return HTTPError("https://api.nbp.pl", code, "x", {}, None)  # type: ignore[arg-type]


def test_the_latest_table_gives_pln_rates_and_cross_rates(
    responder: Responder,
) -> None:
    responder.routes["/A/?format=json"] = lambda: [
        _table("2026-11-27", USD=4.0, EUR=4.4)
    ]
    provider = NbpFxProvider(today=lambda: date(2026, 11, 27))

    assert provider.fetch_fx_rate("USD", "PLN") == Decimal("4.0")
    assert provider.fetch_fx_rate("PLN", "USD") == Decimal("0.25")
    assert provider.fetch_fx_rate("EUR", "USD") == Decimal("1.1")
    assert provider.fetch_fx_rates(["USD", "EUR", "XYZ", "PLN"], "PLN") == {
        "USD": Decimal("4.0"),
        "EUR": Decimal("4.4"),
    }


def test_a_currency_outside_table_a_is_not_quoted(responder: Responder) -> None:
    responder.routes["/A/?format=json"] = lambda: [_table("2026-11-27", USD=4.0)]

    assert (
        NbpFxProvider(today=lambda: date(2026, 11, 27)).fetch_fx_rate("XYZ", "PLN")
        is None
    )
    assert (
        NbpFxProvider(today=lambda: date(2026, 11, 27)).fetch_fx_rate("USD", "XYZ")
        is None
    )


def test_a_history_is_cut_to_the_requested_days(responder: Responder) -> None:
    responder.routes["/2026-11-24/2026-11-25/?format=json"] = lambda: [
        _table("2026-11-24", USD=4.0),
        _table("2026-11-25", USD=4.1),
        _table("2026-11-26", USD=4.2),
    ]

    rates = NbpFxProvider(today=lambda: date(2026, 11, 27)).fetch_fx_close_history(
        "USD", "PLN", date(2026, 11, 24), date(2026, 11, 26)
    )

    assert rates == {
        date(2026, 11, 24): Decimal("4.0"),
        date(2026, 11, 25): Decimal("4.1"),
    }


def test_a_long_history_is_fetched_in_windows_under_the_93_day_limit(
    responder: Responder,
) -> None:
    responder.routes["?format=json"] = lambda: [_table("2026-01-02", USD=4.0)]

    NbpFxProvider(today=lambda: date(2026, 11, 27)).fetch_fx_close_history(
        "USD", "PLN", date(2026, 1, 1), date(2026, 8, 1)
    )

    spans = [
        (date.fromisoformat(url.split("/")[-3]), date.fromisoformat(url.split("/")[-2]))
        for url in responder.urls
    ]
    assert len(spans) == 3
    assert all((last - first).days < 93 for first, last in spans)
    assert spans[0][0] == date(2026, 1, 1)
    assert spans[-1][1] == date(2026, 7, 31)


def test_days_without_a_table_are_an_empty_answer_not_an_error(
    responder: Responder,
) -> None:
    responder.routes["?format=json"] = lambda: _http_error(404)

    assert (
        NbpFxProvider(today=lambda: date(2026, 11, 27)).fetch_fx_close_history(
            "USD", "PLN", date(2026, 11, 28), date(2026, 11, 29)
        )
        == {}
    )


@pytest.mark.parametrize(
    "failure",
    [_http_error(500), URLError("down"), TimeoutError()],
    ids=["http-500", "url-error", "timeout"],
)
def test_network_failures_are_an_outage(
    responder: Responder, failure: Exception
) -> None:
    responder.routes["?format=json"] = lambda: failure

    with pytest.raises(MarketDataUnavailableError):
        NbpFxProvider(today=lambda: date(2026, 11, 27)).fetch_fx_rate("USD", "PLN")


@pytest.mark.parametrize(
    "payload",
    [{"not": "a list"}, [{"effectiveDate": "x", "rates": []}], [{"rates": []}]],
    ids=["not-a-list", "bad-date", "no-date"],
)
def test_an_unexpected_payload_is_an_outage(responder: Responder, payload: Any) -> None:
    responder.routes["?format=json"] = lambda: payload

    with pytest.raises(MarketDataUnavailableError):
        NbpFxProvider(today=lambda: date(2026, 11, 27)).fetch_fx_rate("USD", "PLN")


def test_a_malformed_single_rate_is_skipped(responder: Responder) -> None:
    table = _table("2026-11-27", USD=4.0)
    table["rates"].append({"code": "EUR", "mid": "n/a"})
    table["rates"].append({"code": "GBP", "mid": 0})
    responder.routes["?format=json"] = lambda: [table]

    assert NbpFxProvider(today=lambda: date(2026, 11, 27)).fetch_fx_rates(
        ["USD", "EUR", "GBP"], "PLN"
    ) == {"USD": Decimal("4.0")}


def test_the_cache_spares_the_second_request(responder: Responder) -> None:
    responder.routes["?format=json"] = lambda: [_table("2026-11-27", USD=4.0)]
    provider = NbpFxProvider(TtlCache(), today=lambda: date(2026, 11, 27))

    provider.fetch_fx_rate("USD", "PLN")
    provider.fetch_fx_rate("USD", "PLN")

    assert len(responder.urls) == 1


def test_the_latest_table_of_an_earlier_day_is_not_todays_rate(
    responder: Responder,
) -> None:
    responder.routes["/A/?format=json"] = lambda: [_table("2026-11-27", USD=4.0)]
    saturday = NbpFxProvider(today=lambda: date(2026, 11, 28))

    assert saturday.fetch_fx_rate("USD", "PLN") is None
    assert saturday.fetch_fx_rates(["USD"], "PLN") == {}
    # A history still holds Friday's rate under Friday's date.
    responder.routes["?format=json"] = lambda: [_table("2026-11-27", USD=4.0)]
    assert saturday.fetch_fx_close_history(
        "USD", "PLN", date(2026, 11, 27), date(2026, 11, 28)
    ) == {date(2026, 11, 27): Decimal("4.0")}

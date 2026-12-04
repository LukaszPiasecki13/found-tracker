"""`OpenFigiProvider` with `urlopen` replaced - never hits the network."""

import io
import json
from typing import Any
from urllib.error import URLError

import pytest

from app.core.security_reference import (
    SecurityReferenceQuery,
    SecurityReferenceUnavailableError,
)
from app.infrastructure.market_data.cache import TtlCache
from app.infrastructure.security_reference import openfigi
from app.infrastructure.security_reference.openfigi import OpenFigiProvider


class Responder:
    def __init__(self) -> None:
        self.payloads: list[list[dict[str, str]]] = []
        self.calls = 0
        self.failure: Exception | None = None

    def __call__(self, request: Any, timeout: float) -> io.BytesIO:
        self.calls += 1
        self.payloads.append(json.loads(request.data))
        if self.failure is not None:
            raise self.failure
        return io.BytesIO(
            json.dumps(
                [
                    {
                        "data": [
                            {
                                "ticker": f"T{index}",
                                "name": "Example Security",
                                "exchCode": "UW",
                                "securityType": "Common Stock",
                            }
                        ]
                    }
                    for index, _ in enumerate(self.payloads[-1])
                ]
            ).encode()
        )


@pytest.fixture
def responder(monkeypatch: pytest.MonkeyPatch) -> Responder:
    result = Responder()
    monkeypatch.setattr(openfigi, "urlopen", result)
    return result


def test_lookup_batches_at_most_ten_isins_and_includes_currency(
    responder: Responder,
) -> None:
    queries = [
        SecurityReferenceQuery(f"US000000000{index}", "USD") for index in range(11)
    ]

    result = OpenFigiProvider().find_many(queries)

    assert responder.calls == 2
    assert [len(batch) for batch in responder.payloads] == [10, 1]
    assert responder.payloads[0][0] == {
        "idType": "ID_ISIN",
        "idValue": queries[0].isin,
        "currency": "USD",
    }
    assert result[queries[0]][0].ticker == "T0"
    assert result[queries[-1]][0].ticker == "T0"


def test_lookup_caches_successful_answers(responder: Responder) -> None:
    query = SecurityReferenceQuery("US67066G1040", "USD")
    provider = OpenFigiProvider(TtlCache())

    provider.find_many([query])
    provider.find_many([query])

    assert responder.calls == 1


@pytest.mark.parametrize(
    "failure", [URLError("offline"), TimeoutError()], ids=["network", "timeout"]
)
def test_network_failure_is_reported_as_unavailable(
    responder: Responder, failure: Exception
) -> None:
    responder.failure = failure

    with pytest.raises(SecurityReferenceUnavailableError):
        OpenFigiProvider().find_many([SecurityReferenceQuery("US67066G1040", "USD")])


def test_malformed_provider_response_is_reported_as_unavailable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def malformed(request: Any, timeout: float) -> io.BytesIO:
        return io.BytesIO(b'{"unexpected": true}')

    monkeypatch.setattr(openfigi, "urlopen", malformed)

    with pytest.raises(SecurityReferenceUnavailableError):
        OpenFigiProvider().find_many([SecurityReferenceQuery("US67066G1040", "USD")])


def test_listing_ticker_with_underscore_does_not_invalidate_lookup(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def response(request: Any, timeout: float) -> io.BytesIO:
        return io.BytesIO(
            json.dumps(
                [
                    {
                        "data": [
                            {
                                "ticker": "AAPL",
                                "name": "Apple Inc.",
                                "exchCode": "UW",
                                "securityType": "Common Stock",
                            }
                        ]
                    },
                    {
                        "data": [
                            {
                                "ticker": "NVDA_KZ",
                                "name": "NVIDIA Corporation",
                                "exchCode": "KZ",
                                "securityType": "Common Stock",
                            }
                        ]
                    },
                ]
            ).encode()
        )

    monkeypatch.setattr(openfigi, "urlopen", response)

    queries = [
        SecurityReferenceQuery("US0378331005", "USD"),
        SecurityReferenceQuery("US67066G1040", "USD"),
    ]
    result = OpenFigiProvider().find_many(queries)

    assert result[queries[0]][0].ticker == "AAPL"
    assert result[queries[1]][0].ticker == "NVDA_KZ"

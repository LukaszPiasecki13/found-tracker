"""Response compression: JSON bodies are gzipped for clients that accept it, small
ones are not, and the CORS headers and the rate-limit answer stay intact."""

import pytest
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient
from starlette.middleware.gzip import GZipMiddleware

from app.core.rate_limit import limiter, register_rate_limiting
from app.main import app as real_app

ORIGIN = "http://localhost:5173"
BIG = {"values": [1234.5678] * 400}


def _local_app() -> FastAPI:
    """The same middleware stack as `app.main`, with routes of its own."""
    app = FastAPI()
    app.add_middleware(GZipMiddleware, minimum_size=1000)
    app.add_middleware(CORSMiddleware, allow_origins=[ORIGIN], allow_methods=["*"])
    register_rate_limiting(app)

    @app.get("/big")
    def big() -> dict[str, list[float]]:
        return BIG

    @app.get("/small")
    def small() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/limited")
    @limiter.limit("1/minute")
    def limited(request: Request) -> dict[str, list[float]]:
        return BIG

    return app


@pytest.fixture
def client() -> TestClient:
    return TestClient(_local_app())


def test_large_json_is_gzipped_and_small_is_not(client: TestClient) -> None:
    big = client.get("/big", headers={"Accept-Encoding": "gzip"})
    small = client.get("/small", headers={"Accept-Encoding": "gzip"})

    assert big.headers["content-encoding"] == "gzip"
    assert "Accept-Encoding" in big.headers["vary"]
    assert big.json() == BIG  # the client library inflated it
    assert "content-encoding" not in small.headers
    assert small.json() == {"status": "ok"}


def test_a_client_that_does_not_accept_gzip_gets_the_plain_body(
    client: TestClient,
) -> None:
    response = client.get("/big", headers={"Accept-Encoding": "identity"})

    assert "content-encoding" not in response.headers
    assert response.json() == BIG


def test_cors_headers_remain_on_a_compressed_response(client: TestClient) -> None:
    response = client.get("/big", headers={"Accept-Encoding": "gzip", "Origin": ORIGIN})

    assert response.headers["content-encoding"] == "gzip"
    assert response.headers["access-control-allow-origin"] == ORIGIN


def test_the_rate_limit_answer_keeps_its_contract(client: TestClient) -> None:
    client.get("/limited")
    limited = client.get("/limited", headers={"Origin": ORIGIN})

    assert limited.status_code == 429
    assert limited.json()["code"] == "RATE_LIMIT_EXCEEDED"
    assert limited.headers["access-control-allow-origin"] == ORIGIN


def test_the_real_app_compresses_inside_cors() -> None:
    stack = [middleware.cls for middleware in real_app.user_middleware]

    assert GZipMiddleware in stack
    assert stack.index(CORSMiddleware) < stack.index(GZipMiddleware)

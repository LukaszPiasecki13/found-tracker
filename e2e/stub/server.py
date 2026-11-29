"""Run the API with deterministic market data for the end-to-end suite.

    python -m stub.server --port 8001

Replaces the market-data adapters the way the integration tests do (the builders
in `assets.wiring` are looked up at call time), then serves `app.main:app`.
Rate limiting is off. Refuses to start unless `ENVIRONMENT` is `development` or
`test` and the database is local: the suite creates users and portfolios.
"""

import argparse
import os
from contextlib import suppress
from datetime import timedelta

import uvicorn
from sqlalchemy.engine import make_url

from app.core.config import get_settings
from app.core.dependencies import session_scope
from app.core.rate_limit import limiter
from app.core.utils import utc_today
from app.modules.assets import entrypoints as assets_entrypoints
from app.modules.assets import wiring as assets_wiring
from app.modules.assets.constants import SOURCE_YAHOO
from app.modules.assets.exceptions import CurrencyAlreadyExistsError
from app.modules.assets.schemas.currencies import CurrencyCreateRequest
from stub.market_data import StubBondDataProvider, StubMarketDataProvider

_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


def _refuse_unsafe_target() -> None:
    settings = get_settings()
    if settings.environment not in ("development", "test"):
        raise SystemExit(f"refusing to run the E2E server in {settings.environment}")
    host = make_url(settings.database_url).host or ""
    if host not in _LOCAL_HOSTS:
        raise SystemExit(f"refusing to run the E2E server against {host!r}")


# A currency no provider quotes: created without a rate, it has no rate history, so a
# portfolio in it (or holding assets in it) is "rate missing".
UNQUOTED_CURRENCY = "XTS"


def _seed_reference_data() -> None:
    """The benchmark indices and the unquoted currency the suite uses (idempotent)."""
    assets_entrypoints.seed_benchmark_assets()
    with session_scope() as session, suppress(CurrencyAlreadyExistsError):
        assets_wiring.build_currency_service(session).create(
            CurrencyCreateRequest(code=UNQUOTED_CURRENCY)
        )


def _prefill_price_history() -> None:
    """A year of closes of every asset, as if the daily job had run all that time.

    The chart reads stored closes and only backfills a history that does not reach
    the range start, so tests that open different ranges at the same time would see
    each other's partial backfills. Closes come from the formula of the stub, so a
    test can still compute every value it expects."""
    today = utc_today()
    with session_scope() as session:
        assets = assets_wiring.build_asset_service(session).list_assets()
        market_data = assets_wiring.build_market_data_service(session)
        market_data.backfill_closes(assets, today - timedelta(days=400), today)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", 8001)))
    args = parser.parse_args()
    _refuse_unsafe_target()
    assets_wiring.build_market_data_provider = lambda: StubMarketDataProvider(
        today=utc_today()
    )
    assets_wiring.build_bond_data_provider = StubBondDataProvider
    # NBP is a real network source (ADR-0024): the suite's exchange rates come from
    # the stub provider alone.
    assets_wiring.build_fx_sources = lambda provider: ((SOURCE_YAHOO, provider),)
    # Every test registers its own user from one address: the per-IP limits of
    # sign-up, login and refresh would throttle the suite, not exercise it.
    limiter.enabled = False
    _seed_reference_data()
    _prefill_price_history()
    uvicorn.run("app.main:app", host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()

"""Market data: provider search and quotes, price and FX-rate refresh.

The provider (`MarketDataProvider` port) is an external dependency: a failure to
fetch one instrument is a normal event. Refreshes are best-effort per item - a
failing ticker or currency is logged and skipped, never aborts the rest.

Refreshes write the history (`assets_price`, `assets_fx_rate`) under the day they
run, once per day and source, so repeating one is harmless; the cached
`current_price` / `exchange_rate` follow in the same transaction (ADR-0015). A
quote is taken mid-session as often as at the close, so it is stored as
synthetic; `manual` observations of the same day still outrank it.

Exchange rates come from an ordered list of sources (ADR-0024: NBP first, the
market-data provider after it): each pair goes to the first source that quotes
it, and a source that fails hands the pair to the next one. Every stored rate
carries the source it came from.
"""

import logging
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, replace
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy.exc import SQLAlchemyError

from app.core.market_data import (
    FxRateProvider,
    MarketDataProvider,
    MarketDataUnavailableError,
    Quote,
)
from app.core.utils import utc_today
from app.modules.assets.constants import (
    DEFAULT_CURRENCY_CODE,
    DEFAULT_QUOTE_TYPE,
    SOURCE_YAHOO,
)
from app.modules.assets.domain import storable
from app.modules.assets.exceptions import AssetNotFoundOnProviderError
from app.modules.assets.models.assets import Asset
from app.modules.assets.models.currencies import Currency
from app.modules.assets.repositories.assets import AssetRepository
from app.modules.assets.repositories.currencies import CurrencyRepository
from app.modules.assets.services.fx_rates import FxRateService
from app.modules.assets.services.prices import PriceService

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class AssetDataStatus:
    asset_id: int
    ticker: str
    price_date: date | None
    source: str | None
    stale: bool
    last_success_at: datetime | None


@dataclass(frozen=True, slots=True)
class DataStatus:
    fx_last_success_at: datetime | None
    assets: list[AssetDataStatus]


_BASE_CURRENCY_RATE = Decimal("1")

# A rate source as the service sees it: the name its observations are stored
# under, and the adapter.
type FxSource = tuple[str, FxRateProvider]


class MarketDataService:
    """Reads market data through the injected provider and writes refreshed
    prices and rates."""

    def __init__(
        self,
        asset_repo: AssetRepository,
        currency_repo: CurrencyRepository,
        provider: MarketDataProvider,
        prices: PriceService,
        fx_rates: FxRateService,
        today: Callable[[], date] = utc_today,
        fx_sources: Sequence[FxSource] | None = None,
    ) -> None:
        self._asset_repo = asset_repo
        self._currency_repo = currency_repo
        self._provider = provider
        self._prices = prices
        self._fx_rates = fx_rates
        self._today = today
        # Default: the market-data provider is the only rate source.
        self._fx_sources: tuple[FxSource, ...] = (
            tuple(fx_sources) if fx_sources else ((SOURCE_YAHOO, provider),)
        )

    @staticmethod
    def _with_defaults(quote: Quote) -> Quote:
        return replace(
            quote,
            currency=quote.currency or DEFAULT_CURRENCY_CODE,
            quote_type=quote.quote_type or DEFAULT_QUOTE_TYPE,
        )

    def search(self, query: str) -> list[Quote]:
        """Provider instruments matching `query` (an exact ticker lookup).

        Accepts "TICKER - Name" (as typed into a picker); a hit counts only when
        it has a market price or a previous close. A provider failure is logged
        and yields no hits - search degrades, it does not fail.
        """
        ticker = query.strip().split(" - ")[0].strip().upper()
        if not ticker:
            return []
        try:
            quote = self._provider.fetch_quote(ticker)
        except MarketDataUnavailableError:
            logger.warning("Market data search failed for %s", ticker, exc_info=True)
            return []
        if quote is None or not quote.symbol:
            return []
        if not (quote.regular_market_price or quote.previous_close):
            return []
        return [self._with_defaults(quote)]

    def get_quote(self, ticker: str) -> Quote:
        """Raises AssetNotFoundOnProviderError, MarketDataUnavailableError."""
        quote = self._provider.fetch_quote(ticker)
        if quote is None:
            raise AssetNotFoundOnProviderError
        return self._with_defaults(quote)

    def current_price(self, ticker: str) -> Decimal | None:
        """Provider's current price, `None` when it has none or knows no such
        ticker. Raises MarketDataUnavailableError."""
        quote = self._provider.fetch_quote(ticker)
        return quote.price if quote is not None else None

    def close_history(self, ticker: str, start: date, end: date) -> dict[date, Decimal]:
        """Daily closes for `start <= day < end`. Raises MarketDataUnavailableError."""
        return self._provider.fetch_close_history(ticker, start, end)

    def fx_history(
        self, from_code: str, to_code: str, start: date, end: date
    ) -> tuple[str, dict[date, Decimal]] | None:
        """The daily rates of `to_code` per `from_code` for `start <= day < end`
        from the first source that has any, with that source's name; `None` when
        none has. Raises MarketDataUnavailableError when every source failed."""
        failure: MarketDataUnavailableError | None = None
        answered = False
        for source, fx_provider in self._fx_sources:
            try:
                rates = fx_provider.fetch_fx_close_history(
                    from_code, to_code, start, end
                )
            except MarketDataUnavailableError as exc:
                logger.info(
                    "%s FX history failed for %s/%s", source, from_code, to_code
                )
                failure = exc
                continue
            answered = True
            if rates:
                return source, rates
        if failure is not None and not answered:
            raise failure
        return None

    def current_fx_rate(self, from_code: str, to_code: str) -> Decimal | None:
        """The current rate of `to_code` per `from_code` from the first source that
        quotes it, `None` when none does (a source that failed does not count as
        having answered). Raises MarketDataUnavailableError when every source
        failed."""
        failure: MarketDataUnavailableError | None = None
        answered = False
        for source, fx_provider in self._fx_sources:
            try:
                rate = fx_provider.fetch_fx_rate(from_code, to_code)
            except MarketDataUnavailableError as exc:
                logger.info("%s FX rate failed for %s/%s", source, from_code, to_code)
                failure = exc
                continue
            answered = True
            if rate is not None:
                return rate
        if failure is not None and not answered:
            raise failure
        return None

    def backfill_fx_history(
        self, from_code: str, to_code: str, start: date, end: date
    ) -> int:
        """Store the daily rates of the pair for `start <= day < end` from the first
        source that has them (idempotent per day and source); returns how many were
        stored. Fetched before the transaction opens, so call it outside one - it
        commits. Raises CurrencyNotFoundError (via the rate service, for an unknown
        code), MarketDataUnavailableError when every source failed."""
        found = self.fx_history(from_code, to_code, start, end)
        if found is None:
            return 0
        source, rates = found
        with self._currency_repo.transaction():
            source_currency = self._currency_repo.find_by_code(from_code)
            target_currency = self._currency_repo.find_by_code(to_code)
            if source_currency is None or target_currency is None:
                return 0
            stored = self._fx_rates.record_rates(
                source_currency, target_currency, rates, source=source
            )
            self._currency_repo.flush()
        return stored

    def refresh_asset_prices(self, assets: Iterable[Asset]) -> int:
        """Store today's provider price of each asset in the history (which also
        refreshes `current_price`); returns how many were stored.

        Best-effort per asset: no price or a provider failure skips that asset;
        archived assets are not refreshed. Prices are fetched in one batch before
        the transaction opens.
        """
        selected: dict[int, Asset] = {}
        for asset in assets:
            if asset.archived_at is None:
                selected.setdefault(asset.id, asset)
        fetched = self._fetch_prices([asset.ticker for asset in selected.values()])
        found: list[tuple[Asset, Decimal]] = []
        for asset in selected.values():
            price = fetched.get(asset.ticker)
            if price is None:
                logger.warning("No price available for %s", asset.ticker)
            elif storable(price) is not None:
                found.append((asset, price))

        today = self._today()
        stored = 0
        with self._asset_repo.transaction():
            for asset, price in found:
                # One item failing at the database must not lose the others.
                try:
                    with self._asset_repo.savepoint():
                        stored += self._prices.record_closes(
                            asset,
                            {today: price},
                            source=SOURCE_YAHOO,
                            is_synthetic=True,
                        )
                except SQLAlchemyError:
                    logger.warning(
                        "Price write failed for %s", asset.ticker, exc_info=True
                    )
            self._asset_repo.flush()
        return stored

    def backfill_closes(self, assets: Iterable[Asset], start: date, end: date) -> int:
        """Store the provider's daily closes of each asset for `start <= day < end`
        in the history (idempotent: the same day and source overwrites); returns
        how many were stored. Closes are fetched - concurrently, in one provider
        call - before the transaction opens, so call it outside one - it commits.
        Raises MarketDataUnavailableError (nothing is stored then)."""
        selected: dict[int, Asset] = {}
        for asset in assets:
            selected.setdefault(asset.id, asset)
        if not selected:
            return 0
        histories = self._provider.fetch_close_histories(
            [asset.ticker for asset in selected.values()], start, end
        )
        stored = 0
        with self._asset_repo.transaction():
            for asset in selected.values():
                closes = histories.get(asset.ticker)
                if not closes:
                    continue
                stored += self._prices.record_closes(
                    asset, closes, source=SOURCE_YAHOO, is_synthetic=False
                )
            self._asset_repo.flush()
        return stored

    def list_currency_codes(self) -> list[str]:
        """Codes of every stored currency, by code."""
        return [currency.code for currency in self._currency_repo.list_all()]

    def refresh_currency_rates(self, base_code: str = DEFAULT_CURRENCY_CODE) -> int:
        """Store today's rate of every currency to `base_code` in the history and
        set its cached `exchange_rate` (units of `base_code` per one unit; the base
        itself gets 1); returns how many currencies were updated.

        Best-effort per currency: no rate or a provider failure skips it. Each
        rate source is asked once for every currency it is still missing.
        """
        base_code = base_code.strip().upper()
        currencies = self._currency_repo.list_all()
        base = next((c for c in currencies if c.code == base_code), None)
        fetched = self._fetch_rates(
            [c.code for c in currencies if c.code != base_code], base_code
        )
        rates: list[tuple[Currency, Decimal, str]] = []
        for currency in currencies:
            if currency.code == base_code:
                rates.append((currency, _BASE_CURRENCY_RATE, SOURCE_YAHOO))
            elif currency.code in fetched:
                source, rate = fetched[currency.code]
                rates.append((currency, rate, source))

        today = self._today()
        updated = 0
        with self._currency_repo.transaction():
            for currency, rate, source in rates:
                if currency is base:
                    currency.exchange_rate = rate
                    updated += 1
                    continue
                if base is not None:
                    try:
                        with self._currency_repo.savepoint():
                            self._fx_rates.record_rate(
                                currency,
                                base,
                                rate,
                                rate_date=today,
                                source=source,
                                is_synthetic=True,
                            )
                    except SQLAlchemyError:
                        logger.warning(
                            "Rate write failed for %s", currency.code, exc_info=True
                        )
                        continue
                # The cache is derived from the history only for the system
                # currency; any other base keeps the direct assignment.
                if base is None or base_code != DEFAULT_CURRENCY_CODE:
                    currency.exchange_rate = rate
                updated += 1
            self._currency_repo.flush()
        # A currency whose write failed is not counted: the caller reports it
        # as failed instead of as refreshed.
        return updated

    def data_status(self, *, only_problems: bool = False) -> DataStatus:
        """Freshness of the data: when the provider last wrote a rate, and per
        active asset its price day, source and last provider write. An asset is a
        problem when its price is missing or stale."""
        assets = self._asset_repo.list_all()
        quotes = self._prices.latest_quotes(assets)
        fetched = self._prices.last_provider_fetch(assets)
        rows = []
        for asset in assets:
            quote = quotes.get(asset.id)
            stale = quote is None or quote.stale
            if only_problems and not stale:
                continue
            rows.append(
                AssetDataStatus(
                    asset_id=asset.id,
                    ticker=asset.ticker,
                    price_date=quote.price_date if quote else None,
                    source=quote.source if quote else None,
                    stale=stale,
                    last_success_at=fetched.get(asset.id),
                )
            )
        return DataStatus(
            fx_last_success_at=self._fx_rates.last_provider_fetch(), assets=rows
        )

    def _fetch_prices(self, tickers: list[str]) -> dict[str, Decimal]:
        if not tickers:
            return {}
        try:
            return self._provider.fetch_prices(tickers)
        except MarketDataUnavailableError:
            logger.warning(
                "Price refresh failed for %s", ", ".join(tickers), exc_info=True
            )
            return {}

    def _fetch_rates(
        self, codes: list[str], base_code: str
    ) -> dict[str, tuple[str, Decimal]]:
        """`code -> (source, rate)`: each source in turn for the codes the earlier
        ones did not quote; a failing source is logged and skipped."""
        found: dict[str, tuple[str, Decimal]] = {}
        for source, fx_provider in self._fx_sources:
            missing = [code for code in codes if code not in found]
            if not missing:
                break
            try:
                rates = fx_provider.fetch_fx_rates(missing, base_code)
            except MarketDataUnavailableError:
                logger.warning(
                    "%s rate refresh failed for %s", source, base_code, exc_info=True
                )
                continue
            for code in missing:
                if code in rates:
                    found[code] = (source, rates[code])
        for code in codes:
            if code not in found:
                logger.warning("No rate available for %s/%s", code, base_code)
        return found

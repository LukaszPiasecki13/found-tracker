"""Read caches for one request over the `assets` services.

A chart request reads the same ticker's closes and the same currency pair's rates
for several portfolios; each read is a round trip to the database. The wrappers
here remember a result per argument set for as long as they live, which is the
request: callers create them per call and never keep them, so nothing carries
over between requests, and a value is never older than the request that read it.

`CachedMarketData` forwards the provider calls that write history (backfills) and
drops what they may have changed, so a read after a backfill sees the new rows.
The consumers (`VectorCalculator`, `benchmarks`) depend on the protocols below,
not on the `assets` classes, so they take the wrappers and the services alike."""

from collections.abc import Callable, Iterable, Sequence
from datetime import date
from decimal import Decimal
from typing import Literal, Protocol

from app.core.utils import utc_today
from app.modules.assets.models.assets import Asset
from app.modules.assets.models.fx_rates import FxRate
from app.modules.assets.services.fx_rates import FxQuote, FxRateService
from app.modules.assets.services.market_data import MarketDataService
from app.modules.assets.services.prices import PriceQuote, PriceSeries, PriceService

type Fill = Literal["none", "forward"]
type _SeriesKey = tuple[int, date | None, date | None, str | None, Fill]


class PriceReads(Protocol):
    def series(
        self,
        asset_id: int,
        *,
        from_date: date | None = None,
        to_date: date | None = None,
        source: str | None = None,
        fill: Fill = "none",
    ) -> PriceSeries: ...

    def find_close(
        self, asset_id: int, as_of: date | None = None
    ) -> PriceQuote | None: ...


class FxReads(Protocol):
    def history(
        self,
        from_code: str,
        to_code: str,
        *,
        from_date: date | None = None,
        to_date: date | None = None,
        source: str | None = None,
    ) -> list[FxRate]: ...

    def get_rate(
        self, from_code: str, to_code: str, as_of: date | None = None
    ) -> FxQuote: ...


class MarketCalls(Protocol):
    def backfill_closes(
        self, assets: Iterable[Asset], start: date, end: date
    ) -> int: ...

    def backfill_fx_history(
        self, from_code: str, to_code: str, start: date, end: date
    ) -> int: ...

    def current_price(self, ticker: str) -> Decimal | None: ...

    def current_fx_rate(self, from_code: str, to_code: str) -> Decimal | None: ...


class CachedPrices:
    """`PriceService` reads, remembered for the request. `prefetch` loads the
    series of many assets in one query, `prefetch_quotes` their latest quotes."""

    def __init__(
        self, prices: PriceService, today: Callable[[], date] = utc_today
    ) -> None:
        self._prices = prices
        self._today = today
        self._series: dict[_SeriesKey, PriceSeries] = {}
        self._quotes: dict[int, PriceQuote | None] = {}
        self._closes: dict[tuple[int, date | None], PriceQuote | None] = {}

    def series(
        self,
        asset_id: int,
        *,
        from_date: date | None = None,
        to_date: date | None = None,
        source: str | None = None,
        fill: Fill = "none",
    ) -> PriceSeries:
        key = (asset_id, from_date, to_date, source, fill)
        found = self._series.get(key)
        if found is None:
            found = self._prices.series(
                asset_id,
                from_date=from_date,
                to_date=to_date,
                source=source,
                fill=fill,
            )
            self._series[key] = found
        return found

    def prefetch(
        self,
        asset_ids: Sequence[int],
        *,
        from_date: date,
        to_date: date | None = None,
        source: str | None = None,
        fill: Fill = "none",
    ) -> None:
        """Load the series of the assets not read yet, in one call to the service."""
        missing = [
            asset_id
            for asset_id in dict.fromkeys(asset_ids)
            if (asset_id, from_date, to_date, source, fill) not in self._series
        ]
        if not missing:
            return
        loaded = self._prices.series_many(
            missing, from_date=from_date, to_date=to_date, source=source, fill=fill
        )
        for asset_id, series in loaded.items():
            self._series[(asset_id, from_date, to_date, source, fill)] = series

    def prefetch_quotes(self, assets: Sequence[Asset]) -> None:
        """Load the latest quote of every asset not loaded yet, in one query."""
        missing = [asset for asset in assets if asset.id not in self._quotes]
        if not missing:
            return
        quotes = self._prices.latest_quotes(missing)
        for asset in missing:
            self._quotes[asset.id] = quotes.get(asset.id)

    def find_close(self, asset_id: int, as_of: date | None = None) -> PriceQuote | None:
        """The close pricing the asset on `as_of`. Served from the prefetched
        quotes when asked for today and the latest quote is not later than the
        day (the same row and the same `stale` as the service gives)."""
        if asset_id in self._quotes and as_of in (None, self._today()):
            quote = self._quotes[asset_id]
            if quote is None or quote.price_date <= self._today():
                return quote
        key = (asset_id, as_of)
        if key not in self._closes:
            self._closes[key] = self._prices.find_close(asset_id, as_of)
        return self._closes[key]

    def forget(self, asset_ids: Iterable[int]) -> None:
        """Drop everything remembered of these assets."""
        ids = set(asset_ids)
        for series_key in [key for key in self._series if key[0] in ids]:
            del self._series[series_key]
        for close_key in [key for key in self._closes if key[0] in ids]:
            del self._closes[close_key]
        for asset_id in ids:
            self._quotes.pop(asset_id, None)


class CachedFxRates:
    """`FxRateService` reads, remembered per currency pair for the request."""

    def __init__(self, fx_rates: FxRateService) -> None:
        self._fx = fx_rates
        self._history: dict[
            tuple[str, str, date | None, date | None, str | None], list[FxRate]
        ] = {}
        self._rates: dict[tuple[str, str, date | None], FxQuote] = {}

    def history(
        self,
        from_code: str,
        to_code: str,
        *,
        from_date: date | None = None,
        to_date: date | None = None,
        source: str | None = None,
    ) -> list[FxRate]:
        key = (from_code, to_code, from_date, to_date, source)
        found = self._history.get(key)
        if found is None:
            found = self._fx.history(
                from_code,
                to_code,
                from_date=from_date,
                to_date=to_date,
                source=source,
            )
            self._history[key] = found
        return found

    def get_rate(
        self, from_code: str, to_code: str, as_of: date | None = None
    ) -> FxQuote:
        key = (from_code, to_code, as_of)
        found = self._rates.get(key)
        if found is None:
            found = self._fx.get_rate(from_code, to_code, as_of)
            self._rates[key] = found
        return found

    def forget(self, from_code: str, to_code: str) -> None:
        """Drop the pair in both directions (an inverse rate answers either)."""
        pair = {(from_code, to_code), (to_code, from_code)}
        for history_key in [k for k in self._history if k[:2] in pair]:
            del self._history[history_key]
        for rate_key in [k for k in self._rates if k[:2] in pair]:
            del self._rates[rate_key]


class CachedMarketData:
    """`MarketDataService` calls of a chart request. Backfills are forwarded and
    then drop what they may have changed from the read caches; the provider's
    current price and rate are asked once per ticker and pair."""

    def __init__(
        self,
        market_data: MarketDataService,
        prices: CachedPrices,
        fx_rates: CachedFxRates,
    ) -> None:
        self._market_data = market_data
        self._prices = prices
        self._fx = fx_rates
        self._current_prices: dict[str, Decimal | None] = {}
        self._current_rates: dict[tuple[str, str], Decimal | None] = {}

    def backfill_closes(self, assets: Iterable[Asset], start: date, end: date) -> int:
        selected = list(assets)
        try:
            return self._market_data.backfill_closes(selected, start, end)
        finally:
            self._prices.forget(asset.id for asset in selected)

    def backfill_fx_history(
        self, from_code: str, to_code: str, start: date, end: date
    ) -> int:
        try:
            return self._market_data.backfill_fx_history(from_code, to_code, start, end)
        finally:
            self._fx.forget(from_code, to_code)

    def current_price(self, ticker: str) -> Decimal | None:
        if ticker not in self._current_prices:
            self._current_prices[ticker] = self._market_data.current_price(ticker)
        return self._current_prices[ticker]

    def current_fx_rate(self, from_code: str, to_code: str) -> Decimal | None:
        key = (from_code, to_code)
        if key not in self._current_rates:
            self._current_rates[key] = self._market_data.current_fx_rate(
                from_code, to_code
            )
        return self._current_rates[key]

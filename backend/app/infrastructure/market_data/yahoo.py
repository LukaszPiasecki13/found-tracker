"""Yahoo Finance adapter (`yfinance`) for the `MarketDataProvider` port.

Yahoo is slow per call and rate-limits a client that asks too often, so the
adapter asks as little as it can (ADR-0024): prices of many tickers in one
`yf.download`, the histories of many tickers concurrently, and every successful
answer is kept for a while in the process-wide `TtlCache` it is given.
"""

from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from time import sleep
from typing import Any

import yfinance as yf
from yfinance.exceptions import YFRateLimitError

from app.core.market_data import MarketDataUnavailableError, Quote
from app.core.utils import utc_today
from app.infrastructure.market_data.cache import TtlCache

# How long an answer is reused. A quote or a price moves during a session; a
# daily history of past days does not (today's row is cut off by `end`).
QUOTE_TTL_SECONDS = 5 * 60
HISTORY_TTL_SECONDS = 6 * 60 * 60
# Concurrent history requests: enough to overlap the network waits, few enough
# not to trip Yahoo's rate limit.
MAX_CONCURRENT_REQUESTS = 6
# Pauses before each retry of a history request Yahoo refused with a rate limit
# (shared hosting IPs hit it in bursts that pass within seconds); a limit that
# outlasts them fails the request like any other provider error.
RATE_LIMIT_RETRY_DELAYS_SECONDS = (2.0, 6.0)
# After a limit outlasted the retries, history requests fail at once for this long
# (kept in the shared cache, so every request of the process sees it): a page asking
# for several tickers must not wait out the retries once per ticker.
RATE_LIMIT_COOLDOWN_SECONDS = 60.0
_RATE_LIMITED_KEY = ("history-rate-limited",)
YAHOO_TICKER_ALIASES = {
    "ETFBS80T.WA": "ETFBS80TR.WA",
    "BETAM40T.WA": "ETFBM40TR.WA",
    "CNDX.UK": "CNDX.L",
    "CSPX.UK": "CSPX.L",
    "XNAS.UK": "XNAS.L",
    "DTLA.UK": "DTLA.L",
    "ICOM.UK": "ICOM.L",
    "BRKB": "BRK-B",
}


def _to_decimal(value: object) -> Decimal | None:
    """Provider number -> `Decimal` via `str` (never `Decimal(float)`, ADR-0010);
    missing, non-numeric, NaN and infinite values become `None`."""
    if value is None or isinstance(value, bool):
        return None
    try:
        number = Decimal(str(value))
    except InvalidOperation, ValueError:
        return None
    return number if number.is_finite() else None


def _to_text(value: object) -> str:
    return "" if value is None else str(value)


def _fx_symbol(from_code: str, to_code: str) -> str:
    """Yahoo quotes a pair as `<from><to>=X`, in units of `to` per one `from`."""
    return f"{from_code}{to_code}=X"


class YahooFinanceProvider:
    """`MarketDataProvider` backed by Yahoo Finance.

    Every `yfinance` or network exception is re-raised as
    `MarketDataUnavailableError`, so callers never see library-specific errors.
    Without a `cache` nothing is reused (each call asks Yahoo).
    """

    def __init__(self, cache: TtlCache | None = None) -> None:
        self._cache = cache

    def _cached[T](
        self, key: tuple[object, ...], ttl: float, load: Callable[[], T]
    ) -> T:
        if self._cache is None:
            return load()
        return self._cache.get_or_load(key, ttl, load)

    def fetch_quote(self, ticker: str) -> Quote | None:
        return self._cached(
            ("quote", ticker), QUOTE_TTL_SECONDS, lambda: self._load_quote(ticker)
        )

    def _load_quote(self, ticker: str) -> Quote | None:
        quote = self._quote_from_info(self._info(ticker), ticker)
        if quote is not None and quote.price is not None:
            return quote

        alias = YAHOO_TICKER_ALIASES.get(ticker)
        if alias is None:
            return quote
        alias_quote = self._quote_from_info(
            self._info(alias), ticker, preserve_ticker=True
        )
        if alias_quote is not None and (alias_quote.price is not None or quote is None):
            return alias_quote
        return quote

    @staticmethod
    def _quote_from_info(
        info: dict[str, Any], ticker: str, *, preserve_ticker: bool = False
    ) -> Quote | None:
        symbol = info.get("symbol")
        if not symbol:
            return None
        return Quote(
            symbol=ticker if preserve_ticker else str(symbol),
            name=_to_text(info.get("longName") or info.get("shortName")),
            exchange=_to_text(info.get("exchange")),
            quote_type=_to_text(info.get("quoteType")),
            currency=_to_text(info.get("currency")),
            sector=_to_text(info.get("sector")),
            current_price=_to_decimal(info.get("currentPrice")),
            regular_market_price=_to_decimal(info.get("regularMarketPrice")),
            previous_close=_to_decimal(info.get("previousClose")),
        )

    def fetch_prices(self, tickers: Sequence[str]) -> dict[str, Decimal]:
        """The latest daily close of each ticker - during a session, the price of
        the moment - from one `yf.download` for every ticker not cached. A ticker
        Yahoo answered nothing for is absent; that is remembered for a while only
        when Yahoo did answer for it (a column with no close) - an empty or partial
        answer is how a rate limit looks, and must be asked again."""
        prices: dict[str, Decimal] = {}
        missing: list[str] = []
        for ticker in dict.fromkeys(tickers):
            hit, cached = (
                self._cache.get(("price", ticker), QUOTE_TTL_SECONDS)
                if self._cache is not None
                else (False, None)
            )
            if not hit:
                missing.append(ticker)
            elif isinstance(cached, Decimal):
                prices[ticker] = cached
        if missing:
            fetched, answered = self._download_last_closes(missing)
            for ticker in missing:
                if self._cache is not None and (
                    ticker in fetched or ticker in answered
                ):
                    self._cache.put(("price", ticker), fetched.get(ticker))
                if ticker in fetched:
                    prices[ticker] = fetched[ticker]
        return prices

    def _download_last_closes(
        self, tickers: list[str]
    ) -> tuple[dict[str, Decimal], set[str]]:
        """The last close of each ticker, and the tickers Yahoo answered for."""
        closes, answered = self._download_symbols(tickers)
        aliases = {
            ticker: YAHOO_TICKER_ALIASES[ticker]
            for ticker in tickers
            if ticker in YAHOO_TICKER_ALIASES and ticker not in closes
        }
        if not aliases:
            return closes, answered

        requested = set(tickers)
        retry = list(
            dict.fromkeys(alias for alias in aliases.values() if alias not in requested)
        )
        alias_closes, alias_answered = (
            self._download_symbols(retry) if retry else ({}, set())
        )
        for ticker, alias in aliases.items():
            if alias in closes:
                closes[ticker] = closes[alias]
            elif alias in alias_closes:
                closes[ticker] = alias_closes[alias]
            elif ticker in answered and alias in (answered | alias_answered):
                answered.add(ticker)
        return closes, answered

    @staticmethod
    def _download_symbols(
        tickers: list[str],
    ) -> tuple[dict[str, Decimal], set[str]]:
        """The last close of each symbol, and the symbols Yahoo answered for."""
        try:
            frame = yf.download(
                tickers,
                period="5d",
                interval="1d",
                auto_adjust=False,
                actions=False,
                progress=False,
                threads=True,
                group_by="ticker",
                multi_level_index=True,
            )
        except Exception as exc:
            raise MarketDataUnavailableError(
                f"Could not fetch prices for {len(tickers)} tickers"
            ) from exc
        if frame is None or frame.empty:
            return {}, set()
        closes: dict[str, Decimal] = {}
        answered = set(frame.columns.get_level_values(0)) & set(tickers)
        for ticker in tickers:
            if ticker not in answered:
                continue
            column = frame[ticker].get("Close")
            if column is None:
                continue
            for value in reversed(column.dropna().tolist()):
                price = _to_decimal(value)
                if price:
                    closes[ticker] = price
                    break
        return closes, answered

    def fetch_fx_rate(self, from_code: str, to_code: str) -> Decimal | None:
        return self._cached(
            ("fx", from_code, to_code),
            QUOTE_TTL_SECONDS,
            lambda: self._load_fx_rate(from_code, to_code),
        )

    def _load_fx_rate(self, from_code: str, to_code: str) -> Decimal | None:
        info = self._info(_fx_symbol(from_code, to_code))
        for key in ("bid", "regularMarketPrice", "previousClose"):
            rate = _to_decimal(info.get(key))
            if rate:
                return rate
        return None

    def fetch_fx_rates(
        self, from_codes: Sequence[str], to_code: str
    ) -> dict[str, Decimal]:
        """Each pair's latest daily close, from one batch like `fetch_prices`."""
        symbols = {
            code: _fx_symbol(code, to_code) for code in from_codes if code != to_code
        }
        closes = self.fetch_prices(list(symbols.values()))
        return {
            code: closes[symbol] for code, symbol in symbols.items() if symbol in closes
        }

    def fetch_close_histories(
        self, tickers: Sequence[str], start: date, end: date
    ) -> dict[str, dict[date, Decimal]]:
        """`fetch_close_history` of each ticker, `MAX_CONCURRENT_REQUESTS` at a
        time; the first failure is raised once all have finished."""
        unique = list(dict.fromkeys(tickers))
        if not unique:
            return {}
        workers = min(MAX_CONCURRENT_REQUESTS, len(unique))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = {
                ticker: pool.submit(self.fetch_close_history, ticker, start, end)
                for ticker in unique
            }
        histories: dict[str, dict[date, Decimal]] = {}
        for ticker, future in futures.items():
            closes = future.result()  # re-raises MarketDataUnavailableError
            if closes:
                histories[ticker] = closes
        return histories

    def fetch_close_history(
        self, ticker: str, start: date, end: date
    ) -> dict[date, Decimal]:
        """Cached `_load_close_history`; the caller gets its own copy."""
        closes = self._cached(
            ("history", ticker, start, end),
            HISTORY_TTL_SECONDS,
            lambda: self._load_close_history(ticker, start, end),
        )
        return dict(closes)

    def _load_close_history(
        self, ticker: str, start: date, end: date
    ) -> dict[date, Decimal]:
        """Daily closes for `start <= day < end` in the units of each day.

        Yahoo's `Close` is adjusted for splits even with `auto_adjust=False` (only
        dividends are left alone): after a 10:1 split every earlier close is a tenth
        of what the stock traded at. A ledger holds the quantities of the day, so
        each close is multiplied back by the splits that came after it - the raw
        price, which also never changes when a later split happens (ADR-0015).

        Decision DEC-02: Fetch splits from the `Stock Splits` column in the
        history response (with `actions=True`), not from `handle.splits`."""
        symbols = [ticker]
        alias = YAHOO_TICKER_ALIASES.get(ticker)
        if alias is not None:
            symbols.append(alias)
        for symbol in symbols:
            try:
                # `auto_adjust=False`: a dividend-adjusted close would count a payout
                # twice next to the dividend operation.
                # `actions=True`: the `Stock Splits` column carries the splits. The
                # window
                # reaches today, not just `end`: a split after `end` still rescales the
                # closes before it (DEC-02, ADR-0015), and the rows from `end` on are
                # dropped below.
                frame = self._history_frame(
                    symbol, start, max(end, utc_today() + timedelta(days=1))
                )
            except Exception as exc:
                raise MarketDataUnavailableError(
                    f"Could not fetch price history for {ticker}"
                ) from exc
            closes = self._close_history_from_frame(frame, start, end)
            if closes:
                return closes
        return {}

    def _history_frame(self, symbol: str, start: date, end: date) -> Any:
        """One `Ticker.history` call, repeated after a pause while Yahoo answers
        with a rate limit (`RATE_LIMIT_RETRY_DELAYS_SECONDS`). A limit that outlasts
        the retries starts a cooldown (`RATE_LIMIT_COOLDOWN_SECONDS`) during which
        the call is refused without asking Yahoo; other errors propagate."""
        if self._cache is not None and self._cache.get(
            _RATE_LIMITED_KEY, RATE_LIMIT_COOLDOWN_SECONDS
        )[0]:
            raise YFRateLimitError
        delays = iter(RATE_LIMIT_RETRY_DELAYS_SECONDS)
        while True:
            try:
                return yf.Ticker(symbol).history(
                    start=start,
                    end=end,
                    interval="1d",
                    auto_adjust=False,
                    actions=True,
                )
            except YFRateLimitError:
                delay = next(delays, None)
                if delay is None:
                    if self._cache is not None:
                        self._cache.put(_RATE_LIMITED_KEY, True)
                    raise
                sleep(delay)

    @classmethod
    def _close_history_from_frame(
        cls, frame: Any, start: date, end: date
    ) -> dict[date, Decimal]:
        if frame is None or frame.empty or "Close" not in frame.columns:
            return {}
        splits = cls._splits_from_frame(frame)
        closes: dict[date, Decimal] = {}
        for stamp, value in frame["Close"].items():
            # Keep the exchange-local calendar day; do not convert the time zone.
            day = stamp.date() if isinstance(stamp, datetime) else stamp
            close = _to_decimal(value)
            # `end` is exclusive regardless of the rows returned by yfinance.
            if close is None or not isinstance(day, date) or not start <= day < end:
                continue
            for split_day, ratio in splits:
                if split_day > day:
                    close *= ratio
            closes[day] = close
        return closes

    def fetch_fx_close_history(
        self, from_code: str, to_code: str, start: date, end: date
    ) -> dict[date, Decimal]:
        """Cached `_load_fx_close_history`; the caller gets its own copy."""
        rates = self._cached(
            ("fx_history", from_code, to_code, start, end),
            HISTORY_TTL_SECONDS,
            lambda: self._load_fx_close_history(from_code, to_code, start, end),
        )
        return dict(rates)

    def _load_fx_close_history(
        self, from_code: str, to_code: str, start: date, end: date
    ) -> dict[date, Decimal]:
        """Daily rates for `start <= day < end` (`end` exclusive), e.g. from
        `USDPLN=X`; a currency pair has no splits, so the close is the rate as it
        stood."""
        symbol = _fx_symbol(from_code, to_code)
        try:
            frame = yf.Ticker(symbol).history(
                start=start, end=end, interval="1d", auto_adjust=False
            )
        except Exception as exc:
            raise MarketDataUnavailableError(
                f"Could not fetch FX history for {symbol}"
            ) from exc
        if frame is None or frame.empty or "Close" not in frame.columns:
            return {}

        rates: dict[date, Decimal] = {}
        for stamp, value in frame["Close"].items():
            day = stamp.date() if isinstance(stamp, datetime) else stamp
            rate = _to_decimal(value)
            if rate is None or not isinstance(day, date) or not start <= day < end:
                continue
            rates[day] = rate
        return rates

    @staticmethod
    def _splits_from_frame(frame: Any) -> list[tuple[date, Decimal]]:
        """Every split in the window as (day, ratio new:old) from the `Stock
        Splits` column in the history response (Decision DEC-02)."""
        if frame is None or "Stock Splits" not in getattr(frame, "columns", ()):
            return []
        column = frame["Stock Splits"]
        series = column[column > 0]
        splits: list[tuple[date, Decimal]] = []
        for stamp, value in series.items():
            ratio = _to_decimal(value)
            day = stamp.date() if isinstance(stamp, datetime) else stamp
            if ratio is not None and ratio > 0 and isinstance(day, date):
                splits.append((day, ratio))
        return splits

    @staticmethod
    def _info(symbol: str) -> dict[str, Any]:
        try:
            info = yf.Ticker(symbol).info
        except Exception as exc:
            raise MarketDataUnavailableError(
                f"Could not fetch market data for {symbol}"
            ) from exc
        return info if isinstance(info, dict) else {}

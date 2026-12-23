"""`YahooFinanceProvider` with `yfinance.Ticker` replaced - never hits the network."""

from datetime import date, timedelta
from decimal import Decimal
from typing import Any, ClassVar

import pandas as pd
import pytest
from yfinance.exceptions import YFRateLimitError

from app.core.market_data import MarketDataUnavailableError
from app.core.utils import utc_today
from app.infrastructure.market_data import yahoo
from app.infrastructure.market_data.yahoo import YahooFinanceProvider


class FakeTicker:
    """Stands in for `yfinance.Ticker`; class attributes configure every instance."""

    infos: ClassVar[dict[str, Any]] = {}
    frame: ClassVar[pd.DataFrame | None] = None
    history_frames: ClassVar[dict[str, pd.DataFrame | None]] = {}
    error: ClassVar[Exception | None] = None
    requested: ClassVar[list[str]] = []
    history_kwargs: ClassVar[dict[str, Any]] = {}

    def __init__(self, symbol: str) -> None:
        FakeTicker.requested.append(symbol)
        self.symbol = symbol

    @property
    def info(self) -> Any:
        if FakeTicker.error is not None:
            raise FakeTicker.error
        return FakeTicker.infos.get(self.symbol, {"trailingPegRatio": None})

    def history(self, **kwargs: Any) -> pd.DataFrame | None:
        FakeTicker.history_kwargs = kwargs
        if FakeTicker.error is not None:
            raise FakeTicker.error
        return FakeTicker.history_frames.get(self.symbol, FakeTicker.frame)


@pytest.fixture(autouse=True)
def fake_ticker(monkeypatch: pytest.MonkeyPatch) -> type[FakeTicker]:
    FakeTicker.infos = {}
    FakeTicker.frame = None
    FakeTicker.history_frames = {}
    FakeTicker.error = None
    FakeTicker.requested = []
    FakeTicker.history_kwargs = {}
    monkeypatch.setattr(yahoo.yf, "Ticker", FakeTicker)
    return FakeTicker


@pytest.fixture
def provider() -> YahooFinanceProvider:
    return YahooFinanceProvider()


# --- fetch_quote ---


def test_fetch_quote_maps_the_info_payload(provider: YahooFinanceProvider) -> None:
    FakeTicker.infos["AAPL"] = {
        "symbol": "AAPL",
        "longName": "Apple Inc.",
        "shortName": "Apple",
        "exchange": "NMS",
        "quoteType": "EQUITY",
        "currency": "USD",
        "sector": "Technology",
        "currentPrice": 0.1,
        "regularMarketPrice": 190,
        "previousClose": "189.5",
    }

    quote = provider.fetch_quote("AAPL")

    assert quote is not None
    assert (quote.symbol, quote.name, quote.exchange) == ("AAPL", "Apple Inc.", "NMS")
    assert (quote.quote_type, quote.currency, quote.sector) == (
        "EQUITY",
        "USD",
        "Technology",
    )
    # Through `str`, so 0.1 is exactly 0.1 - not Decimal(0.1)'s binary expansion.
    assert quote.current_price == Decimal("0.1")
    assert quote.regular_market_price == Decimal("190")
    assert quote.previous_close == Decimal("189.5")


def test_fetch_quote_tolerates_missing_and_non_numeric_fields(
    provider: YahooFinanceProvider,
) -> None:
    FakeTicker.infos["XYZ"] = {
        "symbol": "XYZ",
        "shortName": "Xyz Corp",
        "currentPrice": float("nan"),
        "regularMarketPrice": "n/a",
        "previousClose": True,
    }

    quote = provider.fetch_quote("XYZ")

    assert quote is not None
    assert quote.name == "Xyz Corp"
    assert (quote.exchange, quote.quote_type, quote.currency, quote.sector) == (
        "",
        "",
        "",
        "",
    )
    assert quote.current_price is None
    assert quote.regular_market_price is None
    assert quote.previous_close is None
    assert quote.price is None


def test_fetch_quote_of_unknown_symbol_is_none(provider: YahooFinanceProvider) -> None:
    assert provider.fetch_quote("NOPE") is None


@pytest.mark.parametrize(
    ("ticker", "yahoo_ticker"),
    [
        ("ETFBS80T.WA", "ETFBS80TR.WA"),
        ("BETAM40T.WA", "ETFBM40TR.WA"),
        ("CNDX.UK", "CNDX.L"),
        ("CSPX.UK", "CSPX.L"),
        ("XNAS.UK", "XNAS.L"),
        ("DTLA.UK", "DTLA.L"),
        ("ICOM.UK", "ICOM.L"),
        ("BRKB", "BRK-B"),
    ],
)
def test_fetch_quote_uses_a_verified_alias_when_original_is_unknown(
    provider: YahooFinanceProvider, ticker: str, yahoo_ticker: str
) -> None:
    FakeTicker.infos[yahoo_ticker] = {
        "symbol": yahoo_ticker,
        "currentPrice": Decimal("12.5"),
    }

    quote = provider.fetch_quote(ticker)

    assert quote is not None
    assert quote.symbol == ticker
    assert quote.price == Decimal("12.5")
    assert FakeTicker.requested == [ticker, yahoo_ticker]


def test_fetch_quote_prefers_a_valid_original_symbol(
    provider: YahooFinanceProvider,
) -> None:
    FakeTicker.infos["CNDX.UK"] = {
        "symbol": "CNDX.UK",
        "currentPrice": Decimal("13.0"),
    }

    quote = provider.fetch_quote("CNDX.UK")

    assert quote is not None
    assert quote.price == Decimal("13.0")
    assert FakeTicker.requested == ["CNDX.UK"]


def test_fetch_quote_uses_alias_when_original_has_no_usable_price(
    provider: YahooFinanceProvider,
) -> None:
    FakeTicker.infos["CNDX.UK"] = {"symbol": "CNDX.UK", "longName": "Original"}
    FakeTicker.infos["CNDX.L"] = {
        "symbol": "CNDX.L",
        "longName": "Alias",
        "currentPrice": Decimal("12.5"),
    }

    quote = provider.fetch_quote("CNDX.UK")

    assert quote is not None
    assert (quote.symbol, quote.name, quote.price) == (
        "CNDX.UK",
        "Alias",
        Decimal("12.5"),
    )
    assert FakeTicker.requested == ["CNDX.UK", "CNDX.L"]


def test_fetch_quote_wraps_library_errors(provider: YahooFinanceProvider) -> None:
    FakeTicker.error = ConnectionError("network down")

    with pytest.raises(MarketDataUnavailableError) as exc_info:
        provider.fetch_quote("AAPL")

    assert exc_info.value.status_code == 502
    assert exc_info.value.code == "MARKET_DATA_UNAVAILABLE"
    assert isinstance(exc_info.value.__cause__, ConnectionError)


def test_fetch_quote_wraps_errors_raised_by_the_ticker_constructor(
    provider: YahooFinanceProvider, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken_ticker(symbol: str) -> None:
        raise ValueError("bad symbol")

    monkeypatch.setattr(yahoo.yf, "Ticker", broken_ticker)

    with pytest.raises(MarketDataUnavailableError):
        provider.fetch_quote("AAPL")


# --- fetch_fx_rate ---


def test_fetch_fx_rate_uses_the_pair_symbol_and_first_non_zero_value(
    provider: YahooFinanceProvider,
) -> None:
    FakeTicker.infos["EURUSD=X"] = {
        "bid": 0,
        "regularMarketPrice": 1.0842,
        "previousClose": 1.08,
    }

    assert provider.fetch_fx_rate("EUR", "USD") == Decimal("1.0842")
    assert FakeTicker.requested == ["EURUSD=X"]


def test_fetch_fx_rate_without_data_is_none(provider: YahooFinanceProvider) -> None:
    assert provider.fetch_fx_rate("ABC", "USD") is None


def test_fetch_fx_rate_wraps_library_errors(provider: YahooFinanceProvider) -> None:
    FakeTicker.error = RuntimeError("rate limited")

    with pytest.raises(MarketDataUnavailableError):
        provider.fetch_fx_rate("EUR", "USD")


# --- fetch_close_history ---


def test_fetch_close_history_is_end_exclusive_and_drops_gaps(
    provider: YahooFinanceProvider,
) -> None:
    index = pd.DatetimeIndex(
        [
            "2026-01-05 00:00:00-05:00",
            "2026-01-06 00:00:00-05:00",
            "2026-01-07 00:00:00-05:00",
            "2026-01-08 00:00:00-05:00",
        ]
    )
    FakeTicker.frame = pd.DataFrame(
        {"Close": [101.1, float("nan"), 103.3, 104.4]}, index=index
    )

    closes = provider.fetch_close_history("AAPL", date(2026, 1, 5), date(2026, 1, 8))

    assert closes == {
        date(2026, 1, 5): Decimal("101.1"),
        date(2026, 1, 7): Decimal("103.3"),
    }
    assert FakeTicker.history_kwargs == {
        "start": date(2026, 1, 5),
        "end": utc_today() + timedelta(days=1),
        "interval": "1d",
        "auto_adjust": False,
        "actions": True,
    }


@pytest.mark.parametrize(
    "frame", [None, pd.DataFrame(), pd.DataFrame({"Open": [1.0]}, index=[0])]
)
def test_fetch_close_history_without_closes_is_empty(
    provider: YahooFinanceProvider, frame: pd.DataFrame | None
) -> None:
    FakeTicker.frame = frame

    assert (
        provider.fetch_close_history("AAPL", date(2026, 1, 1), date(2026, 2, 1)) == {}
    )


@pytest.mark.parametrize(
    ("ticker", "yahoo_ticker"),
    [
        ("CSPX.UK", "CSPX.L"),
        ("ETFBS80T.WA", "ETFBS80TR.WA"),
        ("BETAM40T.WA", "ETFBM40TR.WA"),
        ("BRKB", "BRK-B"),
    ],
)
def test_fetch_close_history_uses_alias_when_original_has_no_closes(
    provider: YahooFinanceProvider, ticker: str, yahoo_ticker: str
) -> None:
    FakeTicker.history_frames = {
        ticker: pd.DataFrame(),
        yahoo_ticker: pd.DataFrame(
            {"Close": [799.86]}, index=pd.DatetimeIndex(["2026-01-05"])
        ),
    }

    closes = provider.fetch_close_history(ticker, date(2026, 1, 5), date(2026, 1, 6))

    assert closes == {date(2026, 1, 5): Decimal("799.86")}
    assert FakeTicker.requested == [ticker, yahoo_ticker]


def test_fetch_close_history_wraps_library_errors(
    provider: YahooFinanceProvider,
) -> None:
    FakeTicker.error = TimeoutError("slow")

    with pytest.raises(MarketDataUnavailableError) as exc_info:
        provider.fetch_close_history("AAPL", date(2026, 1, 1), date(2026, 2, 1))

    assert isinstance(exc_info.value.__cause__, TimeoutError)


def test_fetch_fx_close_history_uses_the_pair_symbol_and_is_end_exclusive(
    provider: YahooFinanceProvider,
) -> None:
    index = pd.DatetimeIndex(
        [
            "2026-01-05 00:00:00+01:00",
            "2026-01-06 00:00:00+01:00",
            "2026-01-07 00:00:00+01:00",
        ]
    )
    FakeTicker.frame = pd.DataFrame({"Close": [3.61, float("nan"), 3.7]}, index=index)

    rates = provider.fetch_fx_close_history(
        "USD", "PLN", date(2026, 1, 5), date(2026, 1, 7)
    )

    assert rates == {date(2026, 1, 5): Decimal("3.61")}
    assert FakeTicker.requested == ["USDPLN=X"]
    assert FakeTicker.history_kwargs == {
        "start": date(2026, 1, 5),
        "end": date(2026, 1, 7),
        "interval": "1d",
        "auto_adjust": False,
    }


def test_fetch_fx_close_history_wraps_library_errors(
    provider: YahooFinanceProvider,
) -> None:
    FakeTicker.error = TimeoutError("slow")

    with pytest.raises(MarketDataUnavailableError) as exc_info:
        provider.fetch_fx_close_history(
            "EUR", "PLN", date(2026, 1, 1), date(2026, 2, 1)
        )

    assert isinstance(exc_info.value.__cause__, TimeoutError)


def _closes_frame(
    prices: list[float], days: list[str], splits: list[float] | None = None
) -> pd.DataFrame:
    index = pd.DatetimeIndex(
        [f"{day} 00:00:00+02:00" for day in days], tz="Europe/Warsaw"
    )
    frame = pd.DataFrame({"Close": prices}, index=index)
    if splits is not None:
        frame["Stock Splits"] = splits
    return frame


def test_closes_before_a_split_are_returned_in_the_units_of_their_day(
    provider: YahooFinanceProvider,
) -> None:
    # Yahoo's Close is split-adjusted even with auto_adjust=False: the 10:1 split
    # of 31 July made the earlier ~500 look like ~50. Raw prices are restored.
    FakeTicker.frame = _closes_frame(
        [50.2, 49.61, 47.51],
        ["2025-07-30", "2025-07-31", "2025-08-01"],
        splits=[0.0, 10.0, 0.0],
    )

    closes = provider.fetch_close_history("DNP.WA", date(2025, 7, 30), date(2025, 8, 2))

    assert closes == {
        date(2025, 7, 30): Decimal("502.0"),
        date(2025, 7, 31): Decimal("49.61"),  # the split day trades post-split
        date(2025, 8, 1): Decimal("47.51"),
    }


def test_a_split_after_end_still_rescales_the_closes_before_it(
    provider: YahooFinanceProvider,
) -> None:
    # The window ends on 31 July, the split is on 31 July: it lies outside the
    # requested range but the window is fetched up to today, so 30 July is raw.
    FakeTicker.frame = _closes_frame(
        [50.0, 49.0], ["2025-07-30", "2025-07-31"], splits=[0.0, 10.0]
    )

    closes = provider.fetch_close_history(
        "DNP.WA", date(2025, 7, 30), date(2025, 7, 31)
    )

    assert closes == {date(2025, 7, 30): Decimal("500.0")}


def test_several_later_splits_multiply(provider: YahooFinanceProvider) -> None:
    # Two splits: one inside the range, one after it (both come from the window).
    FakeTicker.frame = _closes_frame(
        [10.0, 10.0, 10.0],
        ["2021-07-19", "2021-07-20", "2024-06-10"],
        splits=[0.0, 4.0, 10.0],
    )

    closes = provider.fetch_close_history("NVDA", date(2021, 7, 19), date(2021, 7, 21))

    # The 19th precedes both splits (x40); the 20th is after the first (x10).
    assert closes == {
        date(2021, 7, 19): Decimal("400.0"),
        date(2021, 7, 20): Decimal("100.0"),
    }


# --- batch prices (ADR-0024) ---


def _download_frame(closes: dict[str, list[float]]) -> pd.DataFrame:
    """A `yf.download(group_by="ticker")` frame: (ticker, field) columns."""
    index = pd.DatetimeIndex(["2026-11-25", "2026-11-26", "2026-11-27"])
    columns = {
        (ticker, "Close"): values + [float("nan")] * (3 - len(values))
        for ticker, values in closes.items()
    }
    return pd.DataFrame(columns, index=index)


class FakeDownload:
    """Stands in for `yfinance.download`."""

    def __init__(self, frame: pd.DataFrame | None = None) -> None:
        self.frame = frame
        self.frames: list[pd.DataFrame | None] | None = None
        self.error: Exception | None = None
        self.calls: list[list[str]] = []

    def __call__(self, tickers: list[str], **kwargs: Any) -> pd.DataFrame | None:
        self.calls.append(list(tickers))
        if self.error is not None:
            raise self.error
        if self.frames is not None:
            return self.frames[len(self.calls) - 1]
        return self.frame


@pytest.fixture
def download(monkeypatch: pytest.MonkeyPatch) -> FakeDownload:
    fake = FakeDownload()
    monkeypatch.setattr(yahoo.yf, "download", fake)
    return fake


def test_fetch_prices_is_one_download_taking_each_tickers_last_close(
    provider: YahooFinanceProvider, download: FakeDownload
) -> None:
    download.frame = _download_frame(
        {"AAPL": [1.0, 2.0, 190.5], "CDR.WA": [250.0, 251.5], "GONE": []}
    )

    prices = provider.fetch_prices(["AAPL", "CDR.WA", "GONE", "AAPL", "NOPE"])

    assert download.calls == [["AAPL", "CDR.WA", "GONE", "NOPE"]]
    assert prices == {"AAPL": Decimal("190.5"), "CDR.WA": Decimal("251.5")}


@pytest.mark.parametrize(
    ("ticker", "yahoo_ticker"),
    [
        ("CNDX.UK", "CNDX.L"),
        ("ETFBS80T.WA", "ETFBS80TR.WA"),
        ("BETAM40T.WA", "ETFBM40TR.WA"),
    ],
)
def test_fetch_prices_uses_alias_when_original_has_no_close(
    provider: YahooFinanceProvider,
    download: FakeDownload,
    ticker: str,
    yahoo_ticker: str,
) -> None:
    download.frames = [
        _download_frame({ticker: []}),
        _download_frame({yahoo_ticker: [1589.2]}),
    ]

    prices = provider.fetch_prices([ticker])

    assert download.calls == [[ticker], [yahoo_ticker]]
    assert prices == {ticker: Decimal("1589.2")}


def test_fetch_prices_does_not_use_alias_when_original_has_a_close(
    provider: YahooFinanceProvider, download: FakeDownload
) -> None:
    download.frame = _download_frame({"CNDX.UK": [1590.0]})

    prices = provider.fetch_prices(["CNDX.UK"])

    assert download.calls == [["CNDX.UK"]]
    assert prices == {"CNDX.UK": Decimal("1590.0")}


def test_fetch_prices_reuses_alias_already_in_batch(
    provider: YahooFinanceProvider, download: FakeDownload
) -> None:
    download.frame = _download_frame({"CNDX.UK": [], "CNDX.L": [1589.2]})

    prices = provider.fetch_prices(["CNDX.UK", "CNDX.L"])

    assert download.calls == [["CNDX.UK", "CNDX.L"]]
    assert prices == {
        "CNDX.UK": Decimal("1589.2"),
        "CNDX.L": Decimal("1589.2"),
    }


def test_fetch_prices_without_data_is_empty(
    provider: YahooFinanceProvider, download: FakeDownload
) -> None:
    download.frame = None

    assert provider.fetch_prices(["AAPL"]) == {}
    assert provider.fetch_prices([]) == {}
    assert download.calls == [["AAPL"]]


def test_fetch_prices_wraps_library_errors(
    provider: YahooFinanceProvider, download: FakeDownload
) -> None:
    download.error = RuntimeError("rate limited")

    with pytest.raises(MarketDataUnavailableError):
        provider.fetch_prices(["AAPL"])


def test_fetch_fx_rates_downloads_the_pair_symbols(
    provider: YahooFinanceProvider, download: FakeDownload
) -> None:
    download.frame = _download_frame({"EURPLN=X": [4.3, 4.4], "USDPLN=X": [4.0]})

    rates = provider.fetch_fx_rates(["EUR", "USD", "PLN", "GBP"], "PLN")

    assert download.calls == [["EURPLN=X", "USDPLN=X", "GBPPLN=X"]]
    assert rates == {"EUR": Decimal("4.4"), "USD": Decimal("4.0")}


# --- the cache (ADR-0024) ---


def test_a_cached_provider_asks_yahoo_once_for_the_same_quote() -> None:
    from app.infrastructure.market_data.cache import TtlCache

    cached = YahooFinanceProvider(TtlCache())
    FakeTicker.infos["AAPL"] = {"symbol": "AAPL", "currentPrice": 190}

    first = cached.fetch_quote("AAPL")
    second = cached.fetch_quote("AAPL")

    assert first == second
    assert FakeTicker.requested == ["AAPL"]


def test_a_failure_is_not_cached() -> None:
    from app.infrastructure.market_data.cache import TtlCache

    cached = YahooFinanceProvider(TtlCache())
    FakeTicker.error = RuntimeError("rate limited")
    with pytest.raises(MarketDataUnavailableError):
        cached.fetch_quote("AAPL")
    FakeTicker.error = None
    FakeTicker.infos["AAPL"] = {"symbol": "AAPL"}

    assert cached.fetch_quote("AAPL") is not None


def test_cached_prices_are_not_downloaded_again_and_unknown_ones_are_remembered(
    download: FakeDownload,
) -> None:
    from app.infrastructure.market_data.cache import TtlCache

    cached = YahooFinanceProvider(TtlCache())
    # Yahoo answers for NOPE with a column that has no close: that is remembered.
    download.frame = _download_frame({"AAPL": [190.5], "NOPE": []})

    cached.fetch_prices(["AAPL", "NOPE"])
    prices = cached.fetch_prices(["AAPL", "NOPE", "MSFT"])

    # Second call: only the ticker never asked about.
    assert download.calls == [["AAPL", "NOPE"], ["MSFT"]]
    assert prices == {"AAPL": Decimal("190.5")}


def test_a_cached_history_hands_out_copies(
    provider: YahooFinanceProvider,
) -> None:
    from app.infrastructure.market_data.cache import TtlCache

    cached = YahooFinanceProvider(TtlCache())
    FakeTicker.frame = pd.DataFrame(
        {"Close": [101.1]}, index=pd.DatetimeIndex(["2026-01-05"])
    )

    first = cached.fetch_close_history("AAPL", date(2026, 1, 5), date(2026, 1, 6))
    first.clear()
    second = cached.fetch_close_history("AAPL", date(2026, 1, 5), date(2026, 1, 6))

    assert second == {date(2026, 1, 5): Decimal("101.1")}
    assert FakeTicker.requested == ["AAPL"]


def test_fetch_close_histories_returns_each_ticker_and_raises_on_any_failure(
    provider: YahooFinanceProvider,
) -> None:
    FakeTicker.frame = pd.DataFrame(
        {"Close": [101.1]}, index=pd.DatetimeIndex(["2026-01-05"])
    )

    histories = provider.fetch_close_histories(
        ["AAPL", "MSFT", "AAPL"], date(2026, 1, 5), date(2026, 1, 6)
    )

    assert histories == {
        "AAPL": {date(2026, 1, 5): Decimal("101.1")},
        "MSFT": {date(2026, 1, 5): Decimal("101.1")},
    }
    assert sorted(FakeTicker.requested) == ["AAPL", "MSFT"]
    assert provider.fetch_close_histories([], date(2026, 1, 5), date(2026, 1, 6)) == {}

    FakeTicker.error = RuntimeError("rate limited")
    with pytest.raises(MarketDataUnavailableError):
        provider.fetch_close_histories(["AAPL"], date(2026, 1, 5), date(2026, 1, 6))


def test_a_rate_limited_history_is_retried_after_a_pause(
    provider: YahooFinanceProvider, monkeypatch: pytest.MonkeyPatch
) -> None:
    pauses: list[float] = []
    monkeypatch.setattr(yahoo, "sleep", pauses.append)
    frame = pd.DataFrame({"Close": [101.1]}, index=pd.DatetimeIndex(["2026-01-05"]))
    answers: list[Exception | pd.DataFrame] = [YFRateLimitError(), frame]

    def history(self: FakeTicker, **kwargs: Any) -> pd.DataFrame:
        answer = answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    monkeypatch.setattr(FakeTicker, "history", history)

    closes = provider.fetch_close_history("AAPL", date(2026, 1, 5), date(2026, 1, 6))

    assert closes == {date(2026, 1, 5): Decimal("101.1")}
    assert pauses == [yahoo.RATE_LIMIT_RETRY_DELAYS_SECONDS[0]]


def test_a_history_rate_limit_that_persists_fails_after_the_retries(
    provider: YahooFinanceProvider, monkeypatch: pytest.MonkeyPatch
) -> None:
    pauses: list[float] = []
    monkeypatch.setattr(yahoo, "sleep", pauses.append)
    FakeTicker.error = YFRateLimitError()

    with pytest.raises(MarketDataUnavailableError):
        provider.fetch_close_history("AAPL", date(2026, 1, 5), date(2026, 1, 6))

    assert pauses == list(yahoo.RATE_LIMIT_RETRY_DELAYS_SECONDS)
    assert len(FakeTicker.requested) == len(pauses) + 1


def test_a_persistent_history_rate_limit_starts_a_cooldown_for_every_ticker(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.infrastructure.market_data.cache import TtlCache

    pauses: list[float] = []
    monkeypatch.setattr(yahoo, "sleep", pauses.append)
    cached = YahooFinanceProvider(TtlCache())
    FakeTicker.error = YFRateLimitError()

    for ticker in ("AAPL", "MSFT"):
        with pytest.raises(MarketDataUnavailableError):
            cached.fetch_close_history(ticker, date(2026, 1, 5), date(2026, 1, 6))

    # MSFT was refused at once: Yahoo was asked (and waited for) only about AAPL.
    assert FakeTicker.requested == ["AAPL"] * 3
    assert pauses == list(yahoo.RATE_LIMIT_RETRY_DELAYS_SECONDS)


def test_an_empty_or_partial_download_is_not_remembered_as_no_price(
    download: FakeDownload,
) -> None:
    from app.infrastructure.market_data.cache import TtlCache

    cached = YahooFinanceProvider(TtlCache())
    # Rate limited: nothing at all; then only one of two tickers.
    download.frame = None
    assert cached.fetch_prices(["AAPL", "MSFT"]) == {}
    download.frame = _download_frame({"AAPL": [190.5]})
    assert cached.fetch_prices(["AAPL", "MSFT"]) == {"AAPL": Decimal("190.5")}

    # MSFT was asked again each time; AAPL is cached now.
    assert download.calls == [["AAPL", "MSFT"], ["AAPL", "MSFT"]]
    download.frame = _download_frame({"MSFT": [400.0]})
    assert cached.fetch_prices(["AAPL", "MSFT"]) == {
        "AAPL": Decimal("190.5"),
        "MSFT": Decimal("400.0"),
    }
    assert download.calls[-1] == ["MSFT"]

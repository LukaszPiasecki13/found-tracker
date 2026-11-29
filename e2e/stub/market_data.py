"""Deterministic market data for the end-to-end suite - never touches the network.

Prices are a pure function of the ticker and the day, so a test can compute the
value it expects: `price(ticker, day) = base * (1 + DAILY_DRIFT * days)` where
`days` counts calendar days since `ANCHOR`. Weekends have no close, like on a
real exchange. Exchange rates are constant over time (`USD_PER_UNIT`).
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

from app.core.market_data import BondTerms, Quote

ANCHOR = date(2024, 1, 1)
DAILY_DRIFT = Decimal("0.0005")

# Quote currency and price on `ANCHOR` of every instrument the suite uses.
INSTRUMENTS: dict[str, tuple[str, Decimal, str]] = {
    "AAPL": ("USD", Decimal("180"), "Apple Inc."),
    "MSFT": ("USD", Decimal("370"), "Microsoft Corporation"),
    "NVDA": ("USD", Decimal("50"), "NVIDIA Corporation"),
    "SPY": ("USD", Decimal("470"), "SPDR S&P 500 ETF Trust"),
    "BTC-USD": ("USD", Decimal("42000"), "Bitcoin USD"),
    "ETH-USD": ("USD", Decimal("2300"), "Ethereum USD"),
    "CDR.WA": ("PLN", Decimal("120"), "CD Projekt SA"),
    "PKO.WA": ("PLN", Decimal("50"), "PKO Bank Polski SA"),
    "PKN.WA": ("PLN", Decimal("65"), "Orlen SA"),
    "SAP.DE": ("EUR", Decimal("140"), "SAP SE"),
    "SIE.DE": ("EUR", Decimal("170"), "Siemens AG"),
    # The benchmark indices (`assets.constants.BENCHMARK_ASSETS`).
    "^GSPC": ("USD", Decimal("4700"), "S&P 500"),
    "^NDX": ("USD", Decimal("16500"), "NASDAQ-100"),
    "ETFBW20TR.WA": ("PLN", Decimal("2900"), "Beta ETF WIG20TR"),
    "E2ETEST": ("USD", Decimal("100"), "E2E Test Asset"),
}

# Units of USD per one unit of the currency; constant on every day.
USD_PER_UNIT: dict[str, Decimal] = {
    "USD": Decimal("1"),
    "EUR": Decimal("1.1"),
    "PLN": Decimal("0.25"),
    "GBP": Decimal("1.25"),
    "CHF": Decimal("1.125"),
}


def price_on(ticker: str, day: date) -> Decimal | None:
    """Close of `ticker` on `day`, or `None` for an unknown ticker or a weekend."""
    instrument = INSTRUMENTS.get(ticker.upper())
    if instrument is None or day.weekday() >= 5:
        return None
    _, base, _ = instrument
    days = (day - ANCHOR).days
    return (base * (1 + DAILY_DRIFT * days)).quantize(Decimal("0.0001"))


def rate(from_code: str, to_code: str) -> Decimal | None:
    """Units of `to_code` per one unit of `from_code`."""
    source = USD_PER_UNIT.get(from_code.upper())
    target = USD_PER_UNIT.get(to_code.upper())
    if source is None or target is None:
        return None
    return (source / target).quantize(Decimal("0.00000001"))


def last_trading_day(day: date) -> date:
    while day.weekday() >= 5:
        day -= timedelta(days=1)
    return day


def _days(start: date, end: date) -> list[date]:
    return [start + timedelta(days=n) for n in range((end - start).days)]


@dataclass
class StubMarketDataProvider:
    """`MarketDataProvider` over the formulas above."""

    today: date

    def fetch_quote(self, ticker: str) -> Quote | None:
        instrument = INSTRUMENTS.get(ticker.upper())
        if instrument is None:
            return None
        currency, _, name = instrument
        price = price_on(ticker, last_trading_day(self.today))
        return Quote(
            symbol=ticker.upper(),
            name=name,
            exchange="E2E",
            quote_type="EQUITY",
            currency=currency,
            sector="",
            current_price=price,
            regular_market_price=price,
            previous_close=price,
        )

    def fetch_prices(self, tickers: Sequence[str]) -> dict[str, Decimal]:
        prices = {t: price_on(t, last_trading_day(self.today)) for t in tickers}
        return {ticker: price for ticker, price in prices.items() if price is not None}

    def fetch_fx_rate(self, from_code: str, to_code: str) -> Decimal | None:
        return rate(from_code, to_code)

    def fetch_fx_rates(
        self, from_codes: Sequence[str], to_code: str
    ) -> dict[str, Decimal]:
        rates = {code: rate(code, to_code) for code in from_codes}
        return {code: value for code, value in rates.items() if value is not None}

    def fetch_close_histories(
        self, tickers: Sequence[str], start: date, end: date
    ) -> dict[str, dict[date, Decimal]]:
        histories = {t: self.fetch_close_history(t, start, end) for t in tickers}
        return {ticker: closes for ticker, closes in histories.items() if closes}

    def fetch_close_history(
        self, ticker: str, start: date, end: date
    ) -> dict[date, Decimal]:
        closes = {day: price_on(ticker, day) for day in _days(start, end)}
        return {day: close for day, close in closes.items() if close is not None}

    def fetch_fx_close_history(
        self, from_code: str, to_code: str, start: date, end: date
    ) -> dict[date, Decimal]:
        value = rate(from_code, to_code)
        if value is None:
            return {}
        return {day: value for day in _days(start, end)}


class StubBondDataProvider:
    """`BondDataProvider` that knows no series: bonds stay out of the suite."""

    def fetch_series(self, symbol: str) -> BondTerms | None:
        return None

    def fetch_reference_rate(self) -> Decimal:
        return Decimal("5.75")

    def fetch_cpi(self) -> Decimal | None:
        return None

    def fetch_cpi_history(self) -> dict[date, Decimal]:
        return {}

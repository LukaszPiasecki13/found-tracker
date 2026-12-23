"""Vector arithmetic of the portfolio charts: `VectorCalculator` and the vector
registry (`VECTORS`), shared by `MetricsService` and `AccountMetricsService`.
What one operation contributes is in `operation_flows.py`; parsing and
serializing a request in `vector_requests.py`.

ADR-0005 variant (a): the vector arithmetic stays here, in `services/`, on
`numpy` - `domain/` is standard library only. Prices and rates are read from the
stored history (`assets`' `PriceService`, `FxRateService`, ADR-0015); the provider
is called only to backfill a missing history (`MarketDataService.backfill_closes`)
and for a stale current price or rate, never for a value the database holds
(Decision DEC-01, DEC-13).

Money is `Decimal` until a running total is written into a chart vector; the
vectors themselves are `float` (ADR-0010). Semantics carried over from the
previous implementation:

- the date vector is every day from `start` to `end`, both included;
- an operation lands on day `max(0, (operation_date - start) // 1 day)` (UTC)
  and sets its running total from that day on; operations after `end` count
  for nothing visible;
- an asset's daily value in the portfolio's base currency is quantity x close x
  rate: closes are the provider's (`end` exclusive) laid over the full calendar
  range, the last day takes the current price when `end` is a weekday, then gaps
  are filled forward and backward; the rate is the daily FX rate from the asset's
  currency to the base currency, built the same way; an asset already in the base
  currency has rate 1 and no FX lookup;
- an asset never held in the range is worth 0 and is not looked up; an asset held
  in the range with no market price at all (delisted, unknown to the provider) is
  valued at the prices of its own buys and sells, which is an estimate and is
  logged; a currency pair with no rate at all fails its vector;
- a vector that cannot be computed (no price or rate at all) fails the request -
  zeros would draw a worthless portfolio. A provider outage does not fail an
  asset's price: the stored closes are used, and an asset without any is valued
  at its trade prices like a delisted one (logged); a currency pair that cannot
  be had still fails;
- the cost and cash vectors follow the ledger: buy/sell/dividend amounts carry
  the operation's `fx_rate`, a dividend adds its income to free cash and profit.
  The operation's `fx_rate` is the rate of the day it was booked; the value uses
  the daily rate. On the day of a buy with a constant price and rate, the profit
  moves by exactly the fee, not by the cost;
- all operations of one request share one base currency; mixed bases fail.
"""

import logging
from collections.abc import Callable, Iterable, Sequence
from datetime import date, datetime, timedelta
from decimal import Decimal
from itertools import groupby

import numpy as np

from app.core.market_data import MarketDataUnavailableError
from app.modules.assets.exceptions import RateMissingError as AssetRateMissingError
from app.modules.assets.models.assets import Asset
from app.modules.assets.services.assets import AssetService
from app.modules.portfolios.domain import OperationType
from app.modules.portfolios.exceptions import (
    PriceDataMissingError,
    RateMissingError,
)
from app.modules.portfolios.models import Operation
from app.modules.portfolios.services.benchmarks import benchmark_vectors
from app.modules.portfolios.services.market_reads import (
    FxReads,
    MarketCalls,
    PriceReads,
)
from app.modules.portfolios.services.operation_flows import (
    asset_class_name,
    asset_currency,
    asset_of,
    base_currency_of,
    daily_rates,
    dividend_income_change,
    naive_utc,
    net_deposit_change,
    quantity_change,
    ticker_of,
    transaction_cost_change,
)
from app.modules.portfolios.services.performance import drawdown, twr_index, xirr
from app.modules.portfolios.services.series import (
    LOOKBACK_DAYS,
    Vector,
    carried_into,
    closes_window,
    filled_series,
    reaches,
)

logger = logging.getLogger(__name__)

_DAY_SECONDS = 24 * 60 * 60
_SATURDAY = 5
_ZERO = Decimal("0")
_ONE = Decimal("1")


class VectorCalculator:
    """The vectors of one request; each ticker's prices are fetched once."""

    def __init__(
        self,
        operations: Sequence[Operation],
        start: datetime,
        end: datetime,
        market_data: MarketCalls,
        prices: PriceReads,
        fx_rates: FxReads,
        asset_service: AssetService | None = None,
        benchmarks_json: str | None = None,
    ) -> None:
        self._operations = operations
        self._start = start
        self._end = end
        self._market_data = market_data
        self._prices = prices
        self._fx = fx_rates
        self._asset_service = asset_service
        self._base = base_currency_of(operations)
        self._benchmarks_json = benchmarks_json
        self.length = int((end - start).total_seconds() // _DAY_SECONDS) + 1
        self._closes: dict[str, Vector] = {}
        self._rates: dict[tuple[str, str], Vector] = {}
        self._assets: dict[str, Vector] | None = None
        self._transaction_cost: Vector | None = None
        self._dividend_income: Vector | None = None
        self._net_deposits: Vector | None = None
        self._benchmarks: dict[str, Vector] | None = None

    # --- Building blocks ---

    def dates(self) -> list[datetime]:
        return [self._start + timedelta(days=day) for day in range(self.length)]

    def zeros(self) -> Vector:
        return np.zeros(self.length, dtype=float)

    def _day_index(self, operation: Operation) -> int:
        elapsed = naive_utc(operation.operation_date) - self._start
        return max(0, int(elapsed.total_seconds() / _DAY_SECONDS))

    def _running_total(
        self,
        operations: Iterable[Operation],
        change: Callable[[Operation], Decimal],
    ) -> Vector:
        """From each operation's day on, the running total of `change`."""
        vector = self.zeros()
        total = _ZERO
        ordered = sorted(operations, key=lambda op: naive_utc(op.operation_date))
        for operation in ordered:
            total += change(operation)
            index = self._day_index(operation)
            if index < self.length:
                vector[index:] = float(total)
        return vector

    def _daily_series(
        self,
        label: str,
        history: dict[date, Decimal],
        current: Callable[[], Decimal | None],
    ) -> Vector:
        """One value per day of the calendar range from `history`; the last day
        takes `current` when `end` is a weekday and history has no value for it,
        then gaps are filled forward and backward. `label` names the series in
        the error when it has no value at all."""
        first_day = self._start.date()
        values: list[float | None] = []
        for offset in range(self.length):
            value = history.get(first_day + timedelta(days=offset))
            values.append(float(value) if value is not None else None)
        if self._end.weekday() < _SATURDAY and values[-1] is None:
            latest = current()
            if latest is not None:
                values[-1] = float(latest)
        if values[0] is None:
            # A range that opens on a weekend or holiday starts from the last value
            # before it; only without one is the first later value carried backward.
            carried = carried_into(history, first_day)
            if carried is not None:
                values[0] = float(history[carried])
        return np.array(filled_series(values, label), dtype=float)

    def _close_vector(self, ticker: str, ordered: Sequence[Operation]) -> Vector:
        cached = self._closes.get(ticker)
        if cached is not None:
            return cached

        asset = asset_of(ordered[0])
        try:
            history = self._stored_closes(asset, ordered)
            vector = self._daily_series(
                ticker, history, lambda: self._current_close(asset)
            )
        except PriceDataMissingError:
            # Delisted or unknown to the provider: value the held days at the
            # prices of the ledger's own trades (an estimate, logged).
            logger.warning(
                "No market price for %s; valuing held days at trade prices", ticker
            )
            vector = self._trade_price_vector(ticker, ordered)
        self._closes[ticker] = vector
        return vector

    def _trade_price_vector(self, ticker: str, ordered: Sequence[Operation]) -> Vector:
        """Daily price of the last trade on or before each day, in the asset's
        currency; forward-filled. Only buys and sells carry a trade price."""
        values: list[float | None] = [None] * self.length
        for operation in ordered:
            if operation.operation_type not in (OperationType.BUY, OperationType.SELL):
                continue
            index = self._day_index(operation)
            if index < self.length and operation.price:
                values[index] = float(operation.price)
        return np.array(filled_series(values, ticker), dtype=float)

    def _stored_closes(
        self, asset: Asset, ordered: Sequence[Operation]
    ) -> dict[date, Decimal]:
        """Decision DEC-03: the stored closes of the range. A history that does not
        reach the first held day (`reaches`: a first day on a weekend or a holiday
        is carried over from the close before it, today's synthetic close does not
        count) is backfilled from the provider first
        (`MarketDataService.backfill_closes` commits its own transaction, ADR-0015),
        then read again. A provider failure propagates as MarketDataUnavailableError."""
        start, end = self._start.date(), self._end.date()
        history, solid = self._read_closes(asset.id, start, end)
        first_held = max(start, naive_utc(ordered[0].operation_date).date())
        if not reaches(solid, first_held, start):
            # From the lookback on (a range opening on a weekend needs the close before
            # it); the provider's end is exclusive, so a single day asks for itself.
            lookback = start - timedelta(days=LOOKBACK_DAYS)
            end_exclusive = max(end, start + timedelta(days=1))
            try:
                self._market_data.backfill_closes([asset], lookback, end_exclusive)
            except MarketDataUnavailableError as err:
                # A provider outage (a rate limit, say) must not fail the chart:
                # the stored closes are used. Without a real one (today's synthetic
                # close alone would be stretched into a flat line) the asset falls
                # back to its trade prices (ADR-0022). Both are logged.
                logger.warning(
                    "Price history of %s unavailable; using stored closes",
                    asset.ticker,
                )
                if not solid:
                    raise PriceDataMissingError(asset.ticker) from err
            else:
                history, _ = self._read_closes(asset.id, start, end)
        return history

    def _read_closes(
        self, asset_id: int, start: date, end: date
    ) -> tuple[dict[date, Decimal], list[date]]:
        """Stored closes for `start <= day < end`, one per day (the winning source),
        plus those of the days just before `start` (see `LOOKBACK_DAYS`); a
        single-day range (`start == end`) reads that day. Also the days of the
        closes that are not synthetic (a provider's or manual observation, not a
        quote taken mid-session): only those say the history was fetched (ADR-0024)."""
        first, last = closes_window(start, end)
        series = self._prices.series(asset_id, from_date=first, to_date=last)
        closes = {item.day: item.close for item in series.items}
        return closes, [item.day for item in series.items if not item.is_synthetic]

    def _current_close(self, asset: Asset) -> Decimal | None:
        """Decision DEC-14: the latest stored close while it is fresh, the provider's
        current price only when that close is stale or missing."""
        quote = self._prices.find_close(asset.id, self._end.date())
        if quote is not None and not quote.stale:
            return quote.close
        try:
            return self._market_data.current_price(asset.ticker)
        except MarketDataUnavailableError:
            logger.warning("Current price of %s unavailable", asset.ticker)
            return None

    @property
    def base_currency(self) -> str:
        return self._base

    def rate_vector(self, currency: str, target: str | None = None) -> Vector:
        """Units of `target` (the base currency by default) per one unit of
        `currency`, day by day. A currency already in `target` needs no rate and
        no lookup. Raises RateMissingError when the pair has no rate at all."""
        target = target or self._base
        if currency == target:
            return np.ones(self.length, dtype=float)
        key = (currency, target)
        cached = self._rates.get(key)
        if cached is not None:
            return cached
        try:
            vector = self._daily_series(
                f"{currency}{target}",
                self._stored_rates(currency, target),
                lambda: self._current_rate(currency, target),
            )
        except PriceDataMissingError as err:
            # No rate at all for the pair: the same error every endpoint gives.
            raise RateMissingError from err
        self._rates[key] = vector
        return vector

    def _stored_rates(self, currency: str, target: str) -> dict[date, Decimal]:
        """Decision DEC-13: the stored daily rates of the pair, used only when they
        reach the start of the range (today's synthetic rate does not count). The
        refresh stores today's rate alone, so a short history would be stretched over
        the whole range by the fill; then the provider's history is stored first
        (`MarketDataService.backfill_fx_history` commits its own transaction,
        ADR-0024) and read again - the next request finds it stored."""
        start, end = self._start.date(), self._end.date()
        history, solid = self._read_rates(currency, target, start, end)
        if reaches(solid, start, start):
            return history
        # The provider's end is exclusive: a single-day range still asks for its day.
        first = start - timedelta(days=LOOKBACK_DAYS)
        self._market_data.backfill_fx_history(
            currency, target, first, max(end, start + timedelta(days=1))
        )
        return self._read_rates(currency, target, start, end)[0]

    def _read_rates(
        self, currency: str, target: str, start: date, end: date
    ) -> tuple[dict[date, Decimal], list[date]]:
        """Stored rates of the range plus the days just before `start`, and the days
        of the rates that are not synthetic (today's rate the refresh stores is)."""
        last = max(start, end - timedelta(days=1))
        first = start - timedelta(days=LOOKBACK_DAYS)
        rows = self._fx.history(currency, target, from_date=first, to_date=last)
        solid = [row.rate_date for row in rows if not row.is_synthetic]
        return daily_rates(rows), solid

    def _current_rate(self, currency: str, target: str) -> Decimal | None:
        """Decision DEC-14 for rates: the stored rate while fresh, else the provider."""
        try:
            quote = self._fx.get_rate(currency, target, self._end.date())
        except AssetRateMissingError:
            quote = None
        if quote is not None and not quote.stale:
            return quote.rate
        return self._market_data.current_fx_rate(currency, target)

    def _value_vector(self, ticker: str, operations: Iterable[Operation]) -> Vector:
        """Quantity x close x rate: the value of one asset in the base currency.
        An asset never held in the range is worth zero and needs no price or rate,
        so a sold-out, delisted ticker cannot fail the whole request."""
        ordered = sorted(operations, key=lambda op: naive_utc(op.operation_date))
        quantity = self._quantity_vector(ordered)
        if not quantity.any():
            return self.zeros()
        rate = self.rate_vector(asset_currency(ordered[0]))
        return quantity * self._close_vector(ticker, ordered) * rate

    def _quantity_vector(self, ordered: Sequence[Operation]) -> Vector:
        """The quantity held each day, in the units of that day: a buy or sell
        moves it, a split multiplies it from its day on. The closes are in the
        units of their day too (the provider adapter undoes Yahoo's split
        adjustment), so quantity x close is the value."""
        vector = self.zeros()
        total = _ZERO
        for operation in ordered:
            if operation.operation_type == OperationType.SPLIT:
                total *= operation.ratio or _ONE
            else:
                total += quantity_change(operation)
            index = self._day_index(operation)
            if index < self.length:
                vector[index:] = float(total)
        return vector

    def _trades(self) -> list[Operation]:
        return [
            op
            for op in self._operations
            if op.operation_type
            in (OperationType.BUY, OperationType.SELL, OperationType.SPLIT)
        ]

    def sum_value(self) -> Vector:
        total = self.zeros()
        for vector in self.assets().values():
            total += vector
        return total

    # --- Vectors ---

    def assets(self) -> dict[str, Vector]:
        """Value of each held asset, by ticker (alphabetical)."""
        if self._assets is None:
            trades = sorted(self._trades(), key=ticker_of)
            self._assets = {
                ticker: self._value_vector(ticker, group)
                for ticker, group in groupby(trades, key=ticker_of)
            }
        return self._assets

    def asset_classes(self) -> dict[str, Vector]:
        """Value of the assets of each asset class, by class name."""
        result: dict[str, Vector] = {}
        trades = sorted(self._trades(), key=asset_class_name)
        for class_name, class_trades in groupby(trades, key=asset_class_name):
            total = self.zeros()
            by_ticker = sorted(class_trades, key=ticker_of)
            for ticker, group in groupby(by_ticker, key=ticker_of):
                total += self._value_vector(ticker, group)
            result[class_name] = total
        return result

    def net_deposits(self) -> Vector:
        if self._net_deposits is None:
            cash_operations = [
                op
                for op in self._operations
                if op.operation_type
                in (OperationType.DEPOSIT, OperationType.WITHDRAWAL)
            ]
            self._net_deposits = self._running_total(
                cash_operations, net_deposit_change
            )
        return self._net_deposits

    def transaction_cost(self) -> Vector:
        if self._transaction_cost is None:
            self._transaction_cost = self._running_total(
                self._operations, transaction_cost_change
            )
        return self._transaction_cost

    def dividend_income(self) -> Vector:
        if self._dividend_income is None:
            self._dividend_income = self._running_total(
                self._operations, dividend_income_change
            )
        return self._dividend_income

    def profit(self) -> Vector:
        return self.sum_value() - self.transaction_cost() + self.dividend_income()

    def free_cash(self) -> Vector:
        return self.net_deposits() - self.transaction_cost() + self.dividend_income()

    def portfolio_value(self) -> Vector:
        return self.free_cash() + self.sum_value()

    def twr_index(self) -> Vector:
        return twr_index(self.portfolio_value(), self.net_deposits())

    def drawdown(self) -> Vector:
        return drawdown(self.twr_index())

    def xirr(self) -> Vector:
        return xirr(self.portfolio_value(), self.net_deposits())

    def benchmarks(self) -> dict[str, Vector]:
        """Benchmark indices normalized to 1.0 at the range start, in the
        portfolio's base currency (`benchmarks.py`); `{}` when none is requested
        or the asset service is not wired."""
        if self._benchmarks is None:
            self._benchmarks = (
                {}
                if self._asset_service is None
                else benchmark_vectors(
                    self._benchmarks_json,
                    assets=self._asset_service,
                    prices=self._prices,
                    start=self._start.date(),
                    end=self._end.date(),
                    length=self.length,
                    rate_vector=self.rate_vector,
                    backfill=self._backfill_closes,
                )
            )
        return self._benchmarks

    def _backfill_closes(self, asset: Asset, start: date, end: date) -> None:
        self._market_data.backfill_closes([asset], start, end)


# Request key -> vector. `pocket_value_vector` is the frontend's historical name.
VECTORS: dict[str, Callable[[VectorCalculator], Vector | dict[str, Vector]]] = {
    "assets": VectorCalculator.assets,
    "asset_classes": VectorCalculator.asset_classes,
    "net_deposits_vector": VectorCalculator.net_deposits,
    "transaction_cost_vector": VectorCalculator.transaction_cost,
    "profit_vector": VectorCalculator.profit,
    "dividend_income_vector": VectorCalculator.dividend_income,
    "free_cash_vector": VectorCalculator.free_cash,
    "pocket_value_vector": VectorCalculator.portfolio_value,
    "portfolio_value_vector": VectorCalculator.portfolio_value,
    "twr_index_vector": VectorCalculator.twr_index,
    "drawdown_vector": VectorCalculator.drawdown,
    "xirr_vector": VectorCalculator.xirr,
    "benchmarks": VectorCalculator.benchmarks,
}

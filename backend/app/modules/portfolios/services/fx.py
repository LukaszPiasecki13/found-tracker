"""Cross rates between currencies, for valuing positions quoted abroad.

`assets` stores every currency's rate as "units of the system currency (USD)
per one unit" (`MarketDataService.refresh_currency_rates`), so the rate that
turns one unit of currency `from` into currency `to` is `rate[from] / rate[to]`.
Not stored anywhere: composed here, read-only, for the valuation.

The cached rate is derived from the `assets` rate history (ADR-0015), and the
history alone says whether a currency has a rate at all
(`assets.FxRateService.quoted_currency_ids`): a currency that was never quoted
still carries the column default of 1, which is not a rate - a position that
needs it is valued as "rate missing" instead of silently at 1.
"""

from collections.abc import Iterable
from decimal import Decimal
from typing import Literal, Protocol

from app.modules.assets.constants import DEFAULT_CURRENCY_CODE
from app.modules.assets.exceptions import CurrencyNotFoundError
from app.modules.assets.services.currencies import CurrencyService
from app.modules.assets.services.fx_rates import FxRateService as AssetFxRateService
from app.modules.portfolios.domain import FxMap
from app.modules.portfolios.exceptions import RateMissingError
from app.modules.portfolios.schemas.fx_rates import FxRateResponse

_ONE = Decimal("1")


class _CurrencyLike(Protocol):
    """What the map reads of an `assets` currency."""

    @property
    def id(self) -> int: ...
    @property
    def code(self) -> str: ...
    @property
    def exchange_rate(self) -> Decimal: ...


type Via = Literal["identity", "direct", "inverse", "cross"]


def _usd_rate(currency: _CurrencyLike, quoted: set[int]) -> Decimal | None:
    """USD per one unit of the currency, or `None` when it has no quote."""
    if currency.code == DEFAULT_CURRENCY_CODE:
        return _ONE
    if currency.id in quoted and currency.exchange_rate > 0:
        return currency.exchange_rate
    return None


class FxMapBuilder:
    """Builds the `(from currency id, to currency id) -> rate` map a valuation
    needs. One currency read and one rate-history read per `build`; nothing is
    committed."""

    def __init__(
        self, currency_service: CurrencyService, fx_rates: AssetFxRateService
    ) -> None:
        self._currencies = currency_service
        self._fx_rates = fx_rates

    def build(self, base_currency_ids: Iterable[int]) -> FxMap:
        """Rates into each of the given base currencies, from every other
        currency that has a rate. A base without a rate gets none."""
        return self.build_from(self._currencies.list_currencies(), base_currency_ids)

    def build_from(
        self, currencies: Iterable[_CurrencyLike], base_currency_ids: Iterable[int]
    ) -> FxMap:
        """`build` over currencies the caller has already read."""
        bases = set(base_currency_ids)
        quoted = self._fx_rates.quoted_currency_ids()
        usd_rates = {}
        for currency in currencies:
            rate = _usd_rate(currency, quoted)
            if rate is not None:
                usd_rates[currency.id] = rate
        return {
            (source, base): usd_rates[source] / usd_rates[base]
            for base in bases
            if base in usd_rates
            for source in usd_rates
            if source != base
        }


class FxRateService:
    """One rate between two currencies, for the UI (the buy dialog's hint)."""

    def __init__(
        self, currency_service: CurrencyService, fx_map_builder: FxMapBuilder
    ) -> None:
        self._currencies = currency_service
        self._fx = fx_map_builder

    def quote(self, from_code: str, to_code: str) -> FxRateResponse:
        """The rate turning one unit of `from_code` into `to_code`. Raises
        CurrencyNotFoundError for an unknown code and RateMissingError when
        either currency has no quote."""
        currencies = self._currencies.list_currencies()
        by_code = {c.code: c for c in currencies}
        source = by_code.get(from_code.strip().upper())
        target = by_code.get(to_code.strip().upper())
        if source is None or target is None:
            raise CurrencyNotFoundError
        via: Via
        if source.id == target.id:
            rate, via = _ONE, "identity"
        else:
            found = self._fx.build_from(currencies, [target.id]).get(
                (source.id, target.id)
            )
            if found is None:
                raise RateMissingError
            rate = found
            via = _via(source.code, target.code)
        return FxRateResponse(
            from_currency=source.code,
            to_currency=target.code,
            rate=rate,
            via=via,
        )


def _via(from_code: str, to_code: str) -> Via:
    if to_code == DEFAULT_CURRENCY_CODE:
        return "direct"
    if from_code == DEFAULT_CURRENCY_CODE:
        return "inverse"
    return "cross"

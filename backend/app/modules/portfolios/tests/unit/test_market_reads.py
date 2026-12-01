"""Per-request read caches over the `assets` services: each series, rate and quote
reaches the service once, and a backfill drops what it may have changed."""

from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from app.modules.assets.exceptions import AssetNotFoundError
from app.modules.portfolios.services.market_reads import (
    CachedFxRates,
    CachedMarketData,
    CachedPrices,
)

TODAY = date(2026, 10, 2)
FROM = date(2026, 9, 1)


def _quote(asset_id: int, day: date, close: str = "10", stale: bool = False):
    return SimpleNamespace(
        asset_id=asset_id, price_date=day, close=Decimal(close), stale=stale
    )


@pytest.fixture
def prices() -> MagicMock:
    return MagicMock()


@pytest.fixture
def cached(prices: MagicMock) -> CachedPrices:
    return CachedPrices(prices, today=lambda: TODAY)


def test_cached_prices_serve_the_second_read_from_memory(
    cached: CachedPrices, prices: MagicMock
) -> None:
    first = cached.series(1, from_date=FROM, to_date=TODAY)

    again = cached.series(1, from_date=FROM, to_date=TODAY)
    explicit_defaults = cached.series(
        1, from_date=FROM, to_date=TODAY, source=None, fill="none"
    )

    assert first is again is explicit_defaults
    prices.series.assert_called_once()


def test_a_different_range_or_asset_is_a_separate_entry(
    cached: CachedPrices, prices: MagicMock
) -> None:
    cached.series(1, from_date=FROM, to_date=TODAY)
    cached.series(1, from_date=date(2026, 9, 2), to_date=TODAY)
    cached.series(2, from_date=FROM, to_date=TODAY)
    cached.series(1, from_date=FROM, to_date=TODAY, fill="forward")

    assert prices.series.call_count == 4


def test_a_failed_read_is_not_remembered(
    cached: CachedPrices, prices: MagicMock
) -> None:
    prices.series.side_effect = [AssetNotFoundError(), "series"]

    with pytest.raises(AssetNotFoundError):
        cached.series(1, from_date=FROM)

    assert cached.series(1, from_date=FROM) == "series"


def test_prefetch_loads_only_missing_assets_in_one_call(
    cached: CachedPrices, prices: MagicMock
) -> None:
    prices.series.return_value = "own"
    cached.series(2, from_date=FROM, to_date=TODAY)
    prices.series_many.return_value = {1: "s1", 3: "s3"}

    cached.prefetch([1, 2, 3], from_date=FROM, to_date=TODAY)

    prices.series_many.assert_called_once_with(
        [1, 3], from_date=FROM, to_date=TODAY, source=None, fill="none"
    )
    assert cached.series(1, from_date=FROM, to_date=TODAY) == "s1"
    assert cached.series(3, from_date=FROM, to_date=TODAY) == "s3"
    assert cached.series(2, from_date=FROM, to_date=TODAY) == "own"
    prices.series.assert_called_once()


def test_prefetch_of_nothing_makes_no_call(
    cached: CachedPrices, prices: MagicMock
) -> None:
    cached.prefetch([], from_date=FROM, to_date=TODAY)

    prices.series_many.assert_not_called()


def test_prefetching_the_same_assets_again_makes_no_second_call(
    cached: CachedPrices, prices: MagicMock
) -> None:
    prices.series_many.return_value = {5: "s5"}

    cached.prefetch([5], from_date=FROM, to_date=TODAY)
    cached.prefetch([5], from_date=FROM, to_date=TODAY)

    prices.series_many.assert_called_once()


def test_find_close_is_remembered_per_asset_and_day(
    cached: CachedPrices, prices: MagicMock
) -> None:
    prices.find_close.return_value = _quote(1, TODAY)

    cached.find_close(1, date(2026, 9, 10))
    cached.find_close(1, date(2026, 9, 10))
    cached.find_close(1, date(2026, 9, 11))

    assert prices.find_close.call_count == 2


def test_find_close_served_from_prefetched_quotes_only_for_today(
    cached: CachedPrices, prices: MagicMock
) -> None:
    fresh = _quote(1, date(2026, 10, 1))
    prices.latest_quotes.return_value = {1: fresh}
    prices.find_close.return_value = "from the service"
    cached.prefetch_quotes([SimpleNamespace(id=1), SimpleNamespace(id=2)])

    assert cached.find_close(1, TODAY) is fresh
    assert cached.find_close(1) is fresh
    assert cached.find_close(2, TODAY) is None
    prices.find_close.assert_not_called()
    assert cached.find_close(1, date(2026, 9, 20)) == "from the service"
    prices.find_close.assert_called_once_with(1, date(2026, 9, 20))


def test_a_quote_newer_than_the_day_asked_goes_to_the_service(
    cached: CachedPrices, prices: MagicMock
) -> None:
    prices.latest_quotes.return_value = {1: _quote(1, date(2026, 10, 5))}
    prices.find_close.return_value = "older close"
    cached.prefetch_quotes([SimpleNamespace(id=1)])

    assert cached.find_close(1, TODAY) == "older close"


def test_forget_drops_series_and_quote_of_the_asset_only(
    cached: CachedPrices, prices: MagicMock
) -> None:
    prices.latest_quotes.return_value = {1: _quote(1, TODAY), 2: _quote(2, TODAY)}
    cached.prefetch_quotes([SimpleNamespace(id=1), SimpleNamespace(id=2)])
    cached.series(1, from_date=FROM)
    cached.series(2, from_date=FROM)
    prices.find_close.return_value = "fresh"

    cached.forget([1])

    assert cached.find_close(1, TODAY) == "fresh"
    cached.series(1, from_date=FROM)
    cached.series(2, from_date=FROM)
    assert prices.series.call_count == 3
    assert cached.find_close(2, TODAY).asset_id == 2


def test_fx_history_and_rate_are_remembered_per_pair() -> None:
    fx = MagicMock()
    cached = CachedFxRates(fx)

    cached.history("USD", "PLN", from_date=FROM, to_date=TODAY)
    cached.history("USD", "PLN", from_date=FROM, to_date=TODAY)
    cached.history("EUR", "PLN", from_date=FROM, to_date=TODAY)
    cached.get_rate("USD", "PLN", TODAY)
    cached.get_rate("USD", "PLN", TODAY)

    assert fx.history.call_count == 2
    fx.get_rate.assert_called_once_with("USD", "PLN", TODAY)


def test_a_failed_rate_read_is_not_remembered() -> None:
    fx = MagicMock()
    fx.get_rate.side_effect = [RuntimeError("down"), "rate"]
    cached = CachedFxRates(fx)

    with pytest.raises(RuntimeError):
        cached.get_rate("USD", "PLN", TODAY)

    assert cached.get_rate("USD", "PLN", TODAY) == "rate"


def test_cached_market_data_forgets_after_backfill(prices: MagicMock) -> None:
    market = MagicMock()
    fx = MagicMock()
    cached_prices = CachedPrices(prices, today=lambda: TODAY)
    cached_fx = CachedFxRates(fx)
    data = CachedMarketData(market, cached_prices, cached_fx)
    prices.latest_quotes.return_value = {1: _quote(1, TODAY, "10"), 2: _quote(2, TODAY)}
    cached_prices.prefetch_quotes([SimpleNamespace(id=1), SimpleNamespace(id=2)])
    cached_prices.series(1, from_date=FROM)
    cached_prices.series(2, from_date=FROM)
    prices.find_close.return_value = _quote(1, TODAY, "11")

    data.backfill_closes([SimpleNamespace(id=1)], FROM, TODAY)

    market.backfill_closes.assert_called_once()
    assert cached_prices.find_close(1, TODAY).close == Decimal("11")
    cached_prices.series(1, from_date=FROM)
    cached_prices.series(2, from_date=FROM)
    assert prices.series.call_count == 3
    assert cached_prices.find_close(2, TODAY).close == Decimal("10")


def test_fx_backfill_forgets_only_that_pair() -> None:
    market = MagicMock()
    fx = MagicMock()
    cached_fx = CachedFxRates(fx)
    data = CachedMarketData(market, MagicMock(), cached_fx)
    cached_fx.history("USD", "PLN", from_date=FROM, to_date=TODAY)
    cached_fx.history("EUR", "PLN", from_date=FROM, to_date=TODAY)

    data.backfill_fx_history("USD", "PLN", FROM, TODAY)

    cached_fx.history("USD", "PLN", from_date=FROM, to_date=TODAY)
    cached_fx.history("EUR", "PLN", from_date=FROM, to_date=TODAY)
    assert fx.history.call_count == 3
    market.backfill_fx_history.assert_called_once_with("USD", "PLN", FROM, TODAY)


def test_current_price_and_rate_are_asked_once() -> None:
    market = MagicMock()
    market.current_price.return_value = Decimal("5")
    market.current_fx_rate.return_value = None
    data = CachedMarketData(market, MagicMock(), MagicMock())

    assert data.current_price("AAA") == Decimal("5")
    assert data.current_price("AAA") == Decimal("5")
    assert data.current_fx_rate("USD", "PLN") is None
    assert data.current_fx_rate("USD", "PLN") is None

    market.current_price.assert_called_once_with("AAA")
    market.current_fx_rate.assert_called_once_with("USD", "PLN")

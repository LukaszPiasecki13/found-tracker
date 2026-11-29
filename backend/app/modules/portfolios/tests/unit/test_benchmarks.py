"""`benchmarks.py` - index vectors next to a portfolio (ADR-0023): normalized to
1.0 at the range start, converted to the base currency, never failing the
chart."""

from datetime import date, timedelta
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock

import numpy as np
import pytest

from app.core.market_data import MarketDataUnavailableError
from app.modules.portfolios.services.benchmarks import (
    benchmark_vectors,
    requested_benchmarks,
)

START = date(2026, 1, 1)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (None, []),
        ("", []),
        ("not json", []),
        ('{"sp500": 1}', []),
        ('["sp500", 7, "unknown", "wig20"]', ["sp500", "wig20"]),
    ],
)
def test_requested_benchmarks_keeps_only_known_names(
    raw: str | None, expected: list[str]
) -> None:
    assert requested_benchmarks(raw) == expected


def _series(closes: list[str]) -> SimpleNamespace:
    return SimpleNamespace(
        items=[
            SimpleNamespace(day=START + timedelta(days=i), close=Decimal(close))
            for i, close in enumerate(closes)
        ]
    )


def _vectors(
    assets: MagicMock, prices: MagicMock, raw: str = '["sp500"]'
) -> dict[str, np.ndarray]:
    return benchmark_vectors(
        raw,
        assets=assets,
        prices=prices,
        start=START,
        end=START + timedelta(days=2),
        length=3,
        rate_vector=lambda code: np.full(3, 4.0 if code == "USD" else 1.0),
    )


def _index(asset_type: str = "index") -> SimpleNamespace:
    return SimpleNamespace(
        id=1, asset_type=asset_type, currency=SimpleNamespace(code="USD")
    )


def test_a_benchmark_is_normalized_and_converted() -> None:
    assets, prices = MagicMock(), MagicMock()
    assets.find_by_ticker.return_value = _index()
    prices.series.return_value = _series(["100", "110"])  # the 3rd day carried

    vectors = _vectors(assets, prices)

    assets.find_by_ticker.assert_called_once_with("^GSPC")
    # The index starts at 1.0 although the USD rate is 4.0 on that day; the later
    # days carry the index move and the rate move: (110 / 100) * (4.4 / 4).
    assert vectors["sp500"].tolist() == pytest.approx([1.0, 1.1, 1.1])


@pytest.mark.parametrize(
    ("asset", "closes"),
    [
        (None, ["100"]),  # not seeded
        (_index("stock"), ["100"]),  # a ticker that is not an index asset
        (_index(), []),  # no prices in the range
        (_index(), ["0", "1"]),  # cannot normalize by zero
    ],
)
def test_a_benchmark_that_cannot_be_drawn_is_skipped(
    asset: SimpleNamespace | None, closes: list[str]
) -> None:
    assets, prices = MagicMock(), MagicMock()
    assets.find_by_ticker.return_value = asset
    prices.series.return_value = _series(closes)

    assert _vectors(assets, prices) == {}


def test_a_benchmark_without_stored_history_is_backfilled_once() -> None:
    assets, prices = MagicMock(), MagicMock()
    assets.find_by_ticker.return_value = _index()
    prices.series.side_effect = [_series([]), _series(["100", "110"])]
    stored: list[tuple[object, date, date]] = []

    vectors = benchmark_vectors(
        '["sp500"]',
        assets=assets,
        prices=prices,
        start=START,
        end=START + timedelta(days=2),
        length=3,
        rate_vector=lambda code: np.ones(3),
        backfill=lambda asset, start, end: stored.append((asset, start, end)),
    )

    assert len(stored) == 1
    assert stored[0][1] == START - timedelta(days=7)
    assert vectors["sp500"].tolist() == pytest.approx([1.0, 1.1, 1.1])


def test_a_benchmark_the_provider_cannot_backfill_is_skipped_not_failed() -> None:
    assets, prices = MagicMock(), MagicMock()
    assets.find_by_ticker.return_value = _index()
    prices.series.return_value = _series([])

    def unavailable(*_: object) -> None:
        raise MarketDataUnavailableError

    vectors = benchmark_vectors(
        '["sp500"]',
        assets=assets,
        prices=prices,
        start=START,
        end=START + timedelta(days=2),
        length=3,
        rate_vector=lambda code: np.ones(3),
        backfill=unavailable,
    )

    assert vectors == {}


def test_a_benchmark_range_opening_on_a_weekend_starts_from_the_close_before() -> None:
    assets, prices = MagicMock(), MagicMock()
    assets.find_by_ticker.return_value = _index()
    # Day 0 has no close; the day before it does (100), the first later one is 110.
    prices.series.return_value = SimpleNamespace(
        items=[
            SimpleNamespace(day=START - timedelta(days=1), close=Decimal("100")),
            SimpleNamespace(day=START + timedelta(days=2), close=Decimal("110")),
        ]
    )

    vectors = _vectors(assets, prices)

    assert vectors["sp500"].tolist() == pytest.approx([1.0, 1.0, 1.1 * 4.0 / 4.0])


def test_a_benchmark_with_only_stale_closes_before_the_range_is_skipped() -> None:
    assets, prices = MagicMock(), MagicMock()
    assets.find_by_ticker.return_value = _index()
    # The last stored close is ten days before the range: not a weekend gap to carry
    # over, so the benchmark must not be drawn as a flat line.
    prices.series.return_value = SimpleNamespace(
        items=[SimpleNamespace(day=START - timedelta(days=10), close=Decimal("100"))]
    )

    assert _vectors(assets, prices) == {}

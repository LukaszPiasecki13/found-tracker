"""`benchmarks.py` - index vectors next to a portfolio (ADR-0023): normalized to
1.0 at the range start, converted to the base currency, never failing the
chart."""

from datetime import date, timedelta
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock

import numpy as np
import pytest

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
    assert vectors["sp500"].tolist() == [4.0, 4.4, 4.4]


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

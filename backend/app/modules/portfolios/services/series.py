"""Chart series: the vector type and filling the days a series has no value for.

Floats only here (ADR-0010: chart data); money stays `Decimal` until a running
total is written into a vector."""

import numpy as np
from numpy.typing import NDArray

from app.modules.portfolios.exceptions import PriceDataMissingError

type Vector = NDArray[np.float64]


def filled_series(closes: list[float | None], label: str) -> list[float]:
    """Gaps filled forward, then the leading ones backward. Raises
    PriceDataMissingError (naming `label`) when there is no value at all."""
    filled: list[float | None] = []
    last: float | None = None
    for close in closes:
        if close is not None:
            last = close
        filled.append(last)
    first = next((close for close in filled if close is not None), None)
    if first is None:
        raise PriceDataMissingError(label)
    return [close if close is not None else first for close in filled]

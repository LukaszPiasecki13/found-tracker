"""`TtlCache`: answers reused for a while, failures never kept."""

import pytest

from app.infrastructure.market_data.cache import TtlCache


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def test_a_loaded_value_is_reused_until_its_ttl_passes() -> None:
    clock = Clock()
    cache = TtlCache(clock=clock)
    calls: list[int] = []

    def load() -> int:
        calls.append(1)
        return len(calls)

    assert cache.get_or_load("k", 60, load) == 1
    clock.now += 59
    assert cache.get_or_load("k", 60, load) == 1
    clock.now += 2
    assert cache.get_or_load("k", 60, load) == 2


def test_the_ttl_is_the_callers_not_the_entrys() -> None:
    clock = Clock()
    cache = TtlCache(clock=clock)
    cache.put("k", "v")
    clock.now += 30

    assert cache.get("k", 60) == (True, "v")
    assert cache.get("k", 10) == (False, None)


def test_a_failing_load_stores_nothing() -> None:
    cache = TtlCache()

    def boom() -> int:
        raise RuntimeError("down")

    with pytest.raises(RuntimeError):
        cache.get_or_load("k", 60, boom)

    assert cache.get_or_load("k", 60, lambda: 7) == 7


def test_none_is_a_cached_answer() -> None:
    cache = TtlCache()
    cache.put("k", None)

    assert cache.get("k", 60) == (True, None)


def test_the_oldest_entry_goes_first_when_full() -> None:
    cache = TtlCache(max_entries=2)
    cache.put("a", 1)
    cache.put("b", 2)
    cache.put("c", 3)

    assert cache.get("a", 60) == (False, None)
    assert cache.get("b", 60) == (True, 2)
    assert cache.get("c", 60) == (True, 3)


def test_clear_forgets_everything() -> None:
    cache = TtlCache()
    cache.put("a", 1)

    cache.clear()

    assert cache.get("a", 60) == (False, None)

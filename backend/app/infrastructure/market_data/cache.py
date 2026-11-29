"""A small in-process cache of provider answers with a time to live.

The market-data adapters keep one per process: a page fires several requests at
once and the background jobs may ask the same question again within minutes, but
an external provider is slow and rate-limited. Only successful answers are kept -
a failure is retried on the next call.
"""

from collections import OrderedDict
from collections.abc import Callable, Hashable
from threading import Lock
from time import monotonic


class TtlCache:
    """Thread-safe `key -> value` with a time to live per entry and a size cap
    (the least recently stored entry goes first)."""

    def __init__(
        self,
        max_entries: int = 2048,
        clock: Callable[[], float] = monotonic,
    ) -> None:
        self._entries: OrderedDict[Hashable, tuple[float, object]] = OrderedDict()
        self._max_entries = max_entries
        self._clock = clock
        self._lock = Lock()

    def get(self, key: Hashable, ttl: float) -> tuple[bool, object]:
        """`(True, value)` while the entry of `key` is younger than `ttl`
        seconds, `(False, None)` otherwise."""
        now = self._clock()
        with self._lock:
            entry = self._entries.get(key)
            if entry is not None and now - entry[0] < ttl:
                return True, entry[1]
        return False, None

    def put(self, key: Hashable, value: object) -> None:
        with self._lock:
            self._entries[key] = (self._clock(), value)
            self._entries.move_to_end(key)
            while len(self._entries) > self._max_entries:
                self._entries.popitem(last=False)

    def get_or_load[T](self, key: Hashable, ttl: float, load: Callable[[], T]) -> T:
        """The cached value of `key` while younger than `ttl` seconds, else
        `load()` (outside the lock, so a slow provider call blocks nobody else)
        stored and returned. An exception from `load` propagates; nothing is
        stored then."""
        hit, value = self.get(key, ttl)
        if hit:
            return value  # type: ignore[return-value]
        loaded = load()
        self.put(key, loaded)
        return loaded

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()

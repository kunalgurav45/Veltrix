"""Small thread-safe in-memory TTL cache for provider responses."""
from __future__ import annotations
import threading
import time
from typing import Any, Callable

class TTLCache:
    def __init__(self, ttl_seconds: float = 30.0, max_entries: int = 256):
        if ttl_seconds < 0 or max_entries < 1:
            raise ValueError("ttl_seconds must be >= 0 and max_entries must be >= 1")
        self.ttl_seconds = float(ttl_seconds)
        self.max_entries = int(max_entries)
        self._items: dict[str, tuple[float, Any]] = {}
        self._lock = threading.RLock()

    def get(self, key: str, default=None):
        now = time.monotonic()
        with self._lock:
            item = self._items.get(key)
            if item is None:
                return default
            expires, value = item
            if expires <= now:
                self._items.pop(key, None)
                return default
            return value

    def set(self, key: str, value: Any):
        if self.ttl_seconds == 0:
            return value
        with self._lock:
            now = time.monotonic()
            expired = [k for k, (expires, _) in self._items.items() if expires <= now]
            for k in expired:
                self._items.pop(k, None)
            if key not in self._items and len(self._items) >= self.max_entries:
                oldest = min(self._items, key=lambda k: self._items[k][0])
                self._items.pop(oldest, None)
            self._items[key] = (now + self.ttl_seconds, value)
        return value

    def get_or_set(self, key: str, factory: Callable[[], Any]):
        sentinel = object()
        cached = self.get(key, sentinel)
        if cached is not sentinel:
            return cached
        value = factory()
        self.set(key, value)
        return value

    def clear(self):
        with self._lock:
            self._items.clear()

    def __len__(self):
        with self._lock:
            return len(self._items)

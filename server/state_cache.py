"""Bounded cache of immutable response bytes, shared by HTTP threads."""

from collections import OrderedDict
from threading import RLock


class StateCache:
    def __init__(self, max_bytes=64 * 1024 * 1024):
        self.max_bytes = max_bytes
        self._entries = OrderedDict()
        self._bytes = 0
        self._lock = RLock()
        # Unrelated workspaces must not wait for one expensive cold calculation.
        # Stripes bound lock storage even when many unique workspace IDs are read.
        self._build_locks = [RLock() for _ in range(64)]

    def clear(self):
        with self._lock:
            self._entries.clear()
            self._bytes = 0

    def put(self, key, value):
        with self._lock:
            previous = self._entries.pop(key, None)
            if previous is not None:
                self._bytes -= len(previous)
            if len(value) > self.max_bytes:
                return
            self._entries[key] = value
            self._bytes += len(value)
            while self._bytes > self.max_bytes:
                _, removed = self._entries.popitem(last=False)
                self._bytes -= len(removed)

    def get_or_build(self, key, build):
        with self._lock:
            if key in self._entries:
                self._entries.move_to_end(key)
                return self._entries[key]
        with self._build_locks[hash(key) % len(self._build_locks)]:
            with self._lock:
                if key in self._entries:
                    self._entries.move_to_end(key)
                    return self._entries[key]
            value = build()
            self.put(key, value)
            return value

import unittest
from concurrent.futures import ThreadPoolExecutor
from threading import Event, Lock
from server.state_cache import StateCache


class StateCacheTests(unittest.TestCase):
    def test_byte_limit_eviction_and_oversized_results(self):
        cache = StateCache(max_bytes=8)
        cache.put(('a', 1), b'1234')
        cache.put(('b', 1), b'5678')
        self.assertEqual(cache.get_or_build(('a', 1), lambda: b'bad'), b'1234')
        cache.put(('c', 1), b'abcd')
        self.assertEqual(cache.get_or_build(('b', 1), lambda: b'new'), b'new')
        cache.put(('large', 1), b'0123456789')
        self.assertEqual(cache.get_or_build(('large', 1), lambda: b'small'), b'small')
        cache.clear()
        self.assertEqual(cache.get_or_build(('large', 1), lambda: b'reset'), b'reset')

    def test_same_revision_builds_once_and_unrelated_workspace_can_progress(self):
        cache = StateCache()
        entered = Event()
        release = Event()
        guard = Lock()
        calls = 0
        key = ('slow', 1)
        other = next(('other', n) for n in range(1000) if hash(('other', n)) % 64 != hash(key) % 64)

        def slow():
            nonlocal calls
            with guard:
                calls += 1
            entered.set()
            if not release.wait(3):
                raise TimeoutError('Cache build stuck')
            return b'one calculation'

        with ThreadPoolExecutor(max_workers=10) as pool:
            waiting = [pool.submit(cache.get_or_build, key, slow) for _ in range(8)]
            try:
                self.assertTrue(entered.wait(1))
                self.assertEqual(pool.submit(cache.get_or_build, other, lambda: b'other').result(timeout=1), b'other')
            finally:
                release.set()
            self.assertTrue(all(f.result() == b'one calculation' for f in waiting))
        self.assertEqual(calls, 1)

    def test_failed_build_does_not_poison_revision(self):
        cache = StateCache()

        def fail():
            raise RuntimeError('synthetic')

        with self.assertRaises(RuntimeError):
            cache.get_or_build('key', fail)
        self.assertEqual(cache.get_or_build('key', lambda: b'retry'), b'retry')

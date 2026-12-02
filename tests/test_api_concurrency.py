import asyncio
import unittest
import httpx
from starlette.responses import Response
from server.config import Settings
from server.product import Guard


class APIConcurrencyTests(unittest.IsolatedAsyncioTestCase):
    async def test_bounded_queue_absorbs_burst_and_cancelled_waiters_release_capacity(self):
        full = asyncio.Event()
        release = asyncio.Event()
        active = peak = 0

        async def app(scope, receive, send):
            nonlocal active, peak
            if scope['path'].startswith('/api/'):
                active += 1
                peak = max(peak, active)
                if active == 64:
                    full.set()
                try:
                    await release.wait()
                finally:
                    active -= 1
            await Response('ok')(scope, receive, send)

        guarded = Guard(
            app,
            Settings('unused', 'x' * 32, 'unused-password', site_url='http://127.0.0.1:8100'),
            queue_limit=2,
            queue_timeout=2,
        )
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=guarded), base_url='http://127.0.0.1:8100'
        ) as client:
            active_requests = [asyncio.create_task(client.get('/api/state')) for _ in range(64)]
            waiting = []
            try:
                await asyncio.wait_for(full.wait(), 1)
                waiting = [asyncio.create_task(client.get('/api/state')) for _ in range(2)]

                async def queued():
                    while guarded.waiting != 2:
                        await asyncio.sleep(0.001)

                await asyncio.wait_for(queued(), 1)
                self.assertEqual((await client.get('/api/state')).status_code, 503)
                self.assertEqual((await client.get('/demo')).status_code, 200)
                waiting[0].cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await waiting[0]
                self.assertEqual(guarded.waiting, 1)
            finally:
                release.set()
                results = await asyncio.gather(*active_requests, *waiting, return_exceptions=True)
            # Only the waiter we explicitly cancelled may return an exception.
            self.assertIsInstance(results[64], asyncio.CancelledError)
            for result in results[:64] + results[65:]:
                self.assertIsInstance(result, httpx.Response)
                self.assertEqual(result.status_code, 200)
            self.assertEqual(peak, 64)
            self.assertEqual(guarded.waiting, 0)
            for _ in range(64):
                await asyncio.wait_for(guarded.api_slots.acquire(), 1)
            for _ in range(64):
                guarded.api_slots.release()

    async def test_busy_api_still_serves_demo_and_releases_slots(self):
        entered = 0
        full = asyncio.Event()
        release = asyncio.Event()

        async def app(scope, receive, send):
            nonlocal entered
            if scope['path'].startswith('/api/'):
                entered += 1
                if entered == 64:
                    full.set()
                await release.wait()
            await Response('ok')(scope, receive, send)

        guarded = Guard(
            app, Settings('unused', 'x' * 32, 'unused-password', site_url='http://127.0.0.1:8100'), queue_timeout=0.02
        )
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=guarded), base_url='http://127.0.0.1:8100'
        ) as client:
            pending = [asyncio.create_task(client.get('/api/state')) for _ in range(64)]
            try:
                await asyncio.wait_for(full.wait(), 2)
                response = await client.get('/api/state')
                self.assertEqual(response.status_code, 503)
                self.assertIn('잠시', response.json()['error'])
                self.assertEqual(response.headers['cache-control'], 'no-store')
                self.assertEqual((await client.get('/demo')).status_code, 200)
                self.assertEqual((await client.get('/assets/test.js')).status_code, 200)
            finally:
                release.set()
                responses = await asyncio.gather(*pending)
            self.assertTrue(all(r.status_code == 200 for r in responses))
            self.assertEqual((await client.get('/api/state')).status_code, 200)

    async def test_cancellation_and_application_error_release_api_slot(self):
        entered = asyncio.Event()
        release = asyncio.Event()

        async def app(scope, receive, send):
            if scope['path'] == '/api/wait':
                entered.set()
                await release.wait()
            if scope['path'] == '/api/error':
                raise RuntimeError('synthetic failure')
            await Response('ok')(scope, receive, send)

        guarded = Guard(
            app, Settings('unused', 'x' * 32, 'unused-password', site_url='http://127.0.0.1:8100'), queue_timeout=0.02
        )
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=guarded), base_url='http://127.0.0.1:8100'
        ) as client:
            pending = asyncio.create_task(client.get('/api/wait'))
            await asyncio.wait_for(entered.wait(), 2)
            pending.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await pending
            with self.assertRaises(RuntimeError):
                await client.get('/api/error')
            # Acquiring all original slots proves neither failure permanently consumes capacity.
            for _ in range(64):
                await asyncio.wait_for(guarded.api_slots.acquire(), 1)
            self.assertTrue(guarded.api_slots.locked())
            for _ in range(64):
                guarded.api_slots.release()
            self.assertEqual((await client.get('/api/health')).status_code, 200)

    async def test_api_limit_covers_body_upload_before_application_work(self):
        await self.assert_upload_limit('/api/state')

    async def test_non_api_upload_cannot_bypass_body_memory_limit(self):
        await self.assert_upload_limit('/not-an-api-route')

    async def assert_upload_limit(self, path):
        entered = 0
        full = asyncio.Event()
        release = asyncio.Event()

        async def body():
            nonlocal entered
            entered += 1
            if entered == 64:
                full.set()
            await release.wait()
            yield b'{}'

        async def app(scope, receive, send):
            await Response('ok')(scope, receive, send)

        guarded = Guard(
            app, Settings('unused', 'x' * 32, 'unused-password', site_url='http://127.0.0.1:8100'), queue_timeout=0.02
        )
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=guarded),
            base_url='http://127.0.0.1:8100',
            headers={'Origin': 'http://127.0.0.1:8100', 'Content-Type': 'application/json'},
        ) as client:
            pending = [asyncio.create_task(client.post(path, content=body())) for _ in range(64)]
            try:
                await asyncio.wait_for(full.wait(), 2)
                self.assertEqual((await client.get('/api/state')).status_code, 503)
                self.assertEqual((await client.get('/demo')).status_code, 200)
            finally:
                release.set()
                responses = await asyncio.gather(*pending)
            self.assertTrue(all(r.status_code == 200 for r in responses))

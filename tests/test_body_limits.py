import unittest
from unittest.mock import AsyncMock

import httpx
from starlette.responses import Response

from server.config import Settings
from server.product import Guard


class BodyLimitTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        origin = 'http://localhost:18100'
        self.app = AsyncMock(wraps=Response(status_code=204))
        guard = Guard(self.app, Settings('unused', 'x' * 32, 'unused-password', site_url=origin))
        self.client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=guard),
            base_url=origin,
            headers={'Origin': origin, 'Content-Type': 'application/json'},
        )
        self.addAsyncCleanup(self.client.aclose)

    async def test_oversized_login_is_rejected_before_validation(self):
        chunks = (b'{"password":"test-owner"}'.ljust(16 * 1024), b' ')
        for headers, expected_reads in [({'Content-Length': '16385'}, 0), ({}, 2), ({'Content-Length': '1'}, 2)]:
            with self.subTest(headers=headers):
                reads = 0

                async def upload():
                    nonlocal reads
                    for chunk in chunks:
                        reads += 1
                        yield chunk
                    self.fail('Guard kept reading after the body exceeded the limit')

                response = await self.client.post('/api/auth/login', headers=headers, content=upload())
                self.assertEqual(response.status_code, 413)
                self.assertEqual(response.json(), {'error': '요청 데이터가 너무 커요.'})
                self.assertEqual(response.request.headers.get('Content-Length'), headers.get('Content-Length'))
                self.assertEqual(reads, expected_reads)
                self.app.assert_not_awaited()

    async def test_commands_path_variants_and_unknown_writes_get_the_small_limit(self):
        document = '/api/workspaces/w/documents/d'
        for method, path in [
            ('POST', '/api/auth/login/'),
            ('POST', '/api//auth/login'),
            ('POST', '/api/auth/%6cogin'),
            ('POST', '/API/auth/LOGIN'),
            ('POST', '/api/workspaces'),
            ('PUT', '/api/workspaces/w/editor-password'),
            ('POST', '/api/undo?workspace=w'),
            ('DELETE', document),
            ('POST', document + '/undo'),
            ('POST', document + '%2Ffinalize'),
            ('POST', document + '/share'),
            ('POST', '/api/state'),
            ('PATCH', '/api/unknown'),
            ('POST', '/demo'),
        ]:
            with self.subTest(method=method, path=path):
                response = await self.client.request(method, path, content=b'{}'.ljust(16 * 1024 + 1))
                self.assertEqual(response.status_code, 413)
        self.app.assert_not_awaited()

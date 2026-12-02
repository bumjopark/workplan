"""Instance boundaries and first-run behavior with disposable databases."""

from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import uuid
import unittest

import psycopg
from fastapi.testclient import TestClient

from postgres_fixture import PostgresTestCase
from server.config import Settings
from server.database import Database
from server.product import create_app


class SelfHostedTests(PostgresTestCase):
    def test_owner_password_rotation_revokes_sessions_preserving_spaces(self):
        settings = Settings(self.url, 'x' * 48, 'test-instance-owner')
        origin = settings.site_url

        def client(config):
            return TestClient(create_app(config), base_url=origin, headers={'Origin': origin})

        with client(settings) as first:
            self.assertEqual(first.post('/api/auth/login', json={'password': settings.owner_password}).status_code, 200)
            cookie = first.cookies.get(settings.cookie_name)
            payload = {'name': 'Design', 'startDate': '2026-10-01', 'requestId': str(uuid.uuid4())}
            response = first.post('/api/workspaces', json=payload)
            self.assertEqual(response.status_code, 201)
            wid = response.json()['workspaceId']
            self.assertEqual(first.post('/api/workspaces', json=payload).json()['workspaceId'], wid)
            self.assertEqual(
                first.put(
                    f'/api/workspaces/{wid}/editor-password', json={'password': settings.owner_password}
                ).status_code,
                400,
            )
            self.assertEqual(len(first.get('/api/workspaces').json()), 1)
        updated = replace(settings, owner_password='new-instance-owner')
        with client(updated) as second:
            second.cookies.set(settings.cookie_name, cookie)
            self.assertEqual(second.get('/api/workspaces').status_code, 401)
            second.cookies.clear()
            self.assertEqual(second.post('/api/auth/login', json={'password': updated.owner_password}).status_code, 200)
            self.assertEqual(second.get('/api/workspaces').json()[0]['id'], wid)
            self.assertEqual(second.post('/api/auth/logout', json={}).status_code, 200)
            self.assertEqual(second.get('/api/workspaces').status_code, 401)

    def test_browser_cache_refreshes_unversioned_assets_after_an_update(self):
        settings = Settings(self.url, 's' * 48, 'test-owner-pass')
        with TemporaryDirectory() as directory:
            dist = Path(directory) / 'dist'
            files = [
                'index.html',
                'favicon.svg',
                'licenses/dependencies.md',
                'assets/main-XYZ123.js',
                'media/demo-012345abcdef.mp4',
            ]
            for name in files:
                file = dist / name
                file.parent.mkdir(exist_ok=True, parents=True)
                file.write_text('fixture')
            with (
                patch('server.product.ROOT', Path(directory)),
                TestClient(create_app(settings), base_url=settings.site_url) as client,
            ):
                for name, policy in zip(
                    files, ['no-store', 'no-cache', 'no-cache', 'immutable', 'immutable'], strict=True
                ):
                    response = client.get('/' + name)
                    self.assertEqual(response.status_code, 200)
                    self.assertIn(policy, response.headers['cache-control'])
                self.assertEqual(client.get('/demo').headers['cache-control'], 'no-store')

    def test_initialization_refuses_an_existing_database(self):
        with psycopg.connect(self.url) as db:
            db.execute("CREATE TABLE other_project(id int)")
        with self.assertRaisesRegex(RuntimeError, 'empty database'):
            Database(self.url).open()
        with psycopg.connect(self.url) as db:
            self.assertEqual(
                db.execute("SELECT tablename FROM pg_tables WHERE schemaname=current_schema()").fetchall(),
                [('other_project',)],
            )


class OriginTests(unittest.TestCase):
    def test_public_url_matches_the_origin_serialized_by_browsers(self):
        settings = Settings('db', 'x' * 32, 'example-owner')
        for configured, expected in [
            ('https://Plan.Example.com:443/', 'https://plan.example.com'),
            ('http://LOCALHOST:80', 'http://localhost'),
            ('http://[::1]:8081', 'http://[::1]:8081'),
            ('https://예시.example', 'https://xn--vv4b11d.example'),
        ]:
            self.assertEqual(replace(settings, site_url=configured).validate().site_url, expected)

    def test_loopback_https_and_explicit_lan(self):
        settings = Settings('db', 'x' * 32, 'example-owner')
        self.assertFalse(settings.validate().secure)
        self.assertTrue(replace(settings, site_url='https://planner.example.com').validate().secure)
        with self.assertRaises(ValueError):
            replace(settings, site_url='http://192.168.1.20:8100').validate()
        self.assertFalse(replace(settings, site_url='http://192.168.1.20:8100', allow_http=True).validate().secure)
        with self.assertRaises(ValueError):
            replace(settings, site_url='http://0.0.0.0:8100', allow_http=True).validate()

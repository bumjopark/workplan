"""Archival API guarantees, checked against actual persisted bytes and history."""

import copy
import uuid
from fastapi.testclient import TestClient
from server.config import Settings
from server.product import create_app
from test_baselines import baseline_data
from test_documents import data
from document_fixture import insert_document
from postgres_fixture import PostgresTestCase


class LegacyDocumentTests(PostgresTestCase):
    def setUp(self):
        super().setUp()
        origin = 'https://gantt.example.com'
        self.app = create_app(
            Settings(
                self.url, 'test-secret-' * 8, owner_password='test-owner-password', site_url=origin, rate_limits=False
            ),
        )
        self.owner = TestClient(self.app, base_url=origin, headers={'Origin': origin})
        self.owner.__enter__()
        self.addCleanup(self.owner.__exit__, None, None, None)
        self.assertEqual(self.owner.post('/api/auth/login', json={'password': 'test-owner-password'}).status_code, 200)
        self.state = self.owner.post('/api/workspaces', json={'name': '문서 검증', 'startDate': '2026-09-14'}).json()
        self.workspace = self.state['workspaceId']
        self.base = f'/api/workspaces/{self.workspace}/documents'
        self.visitor = TestClient(self.app, base_url=origin, headers={'Origin': origin})
        self.addCleanup(self.visitor.close)

    def seed(self):
        return [
            insert_document(
                self.app.state.db,
                self.workspace,
                data(kind),
                status=status,
                share_token='old-final-link' if status == 'final' else None,
            )
            for kind, status in [('wbs', 'draft'), ('wbs', 'final'), ('effort', 'draft')]
        ]

    def bytes(self):
        with self.app.state.db.connection() as db:
            return (
                db.execute(
                    'SELECT id,revision,status,data::text,share_token FROM moa_documents ORDER BY id'
                ).fetchall(),
                db.execute(
                    'SELECT document_id,revision,data::text FROM moa_document_history ORDER BY document_id,revision'
                ).fetchall(),
            )

    def test_C449_legacy_creation_rejected_and_baseline_accepted(self):
        documents = self.seed()
        before = self.bytes()
        for kind in ['wbs', 'effort']:
            response = self.owner.post(self.base, json={'id': str(uuid.uuid4()), 'data': data(kind)})
            self.assertEqual(response.status_code, 400, response.text)
            self.assertIn('읽기 전용', response.text)
            self.assertIn('기준선', response.text)
            self.assertEqual(self.bytes(), before)
        changed = copy.deepcopy(documents[0]['data'])
        changed['title'] = 'Same ID, different content'
        response = self.owner.post(self.base, json={'id': documents[0]['id'], 'data': changed})
        self.assertEqual(response.status_code, 400, response.text)
        self.assertEqual(self.bytes(), before)
        self.assertEqual(self.owner.post(self.base, json={'id': 'baseline', 'data': baseline_data()}).status_code, 201)

    def test_C450_all_save_and_undo_are_rejected_without_consuming_history(self):
        docs = self.seed()
        docs.append(self.owner.post(self.base, json={'id': 'baseline', 'data': baseline_data()}).json())
        before = self.bytes()
        for doc in docs:
            path = self.base + '/' + doc['id']
            changed = copy.deepcopy(doc['data'])
            changed['title'] = 'Changed'
            for method, suffix, extra in [('PUT', '', {'data': changed}), ('POST', '/undo', {})]:
                response = self.owner.request(method, path + suffix, json={'revision': doc['revision'], **extra})
                self.assertEqual(response.status_code, 409, response.text)
                self.assertIn('기준선', response.text)
                self.assertEqual(self.bytes(), before)

    def test_C451_finalize_copies_exact_bytes_preserving_draft_and_history(self):
        draft = self.seed()[0]
        before = self.bytes()
        response = self.owner.post(
            self.base + '/' + draft['id'] + '/finalize', json={'revision': 3, 'id': 'final-copy'}
        )
        self.assertEqual(response.status_code, 201, response.text)
        rows, history = self.bytes()
        self.assertEqual(history, before[1])
        self.assertEqual([r for r in rows if r['id'] != 'final-copy'], before[0])
        new = next(r for r in rows if r['id'] == 'final-copy')
        old = next(r for r in rows if r['id'] == draft['id'])
        self.assertEqual(new['data'], old['data'])
        self.assertEqual((new['status'], new['revision']), ('final', 1))
        self.assertEqual(
            self.owner.post(
                self.base + '/' + draft['id'] + '/finalize', json={'revision': 3, 'id': 'final-copy'}
            ).status_code,
            201,
        )

    def test_C452_production_has_no_fixture_route(self):
        self.assertFalse(any(getattr(route, 'path', '').startswith('/__test/') for route in self.app.routes))
        self.assertIn(
            self.owner.post('/__test/documents', json={'workspace': self.workspace, 'data': data()}).status_code,
            [404, 405],
        )
        self.assertEqual(self.owner.get(self.base).json(), [])

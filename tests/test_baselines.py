import copy
import json
import uuid
from concurrent.futures import ThreadPoolExecutor

from psycopg.types.json import Jsonb

from fastapi.testclient import TestClient
from postgres_fixture import PostgresTestCase
from server.config import Settings
from server.product import create_app
from test_documents import data as legacy_data


def baseline_data():
    # Hand calculation: five 8-hour days = 2400 minutes = 0.250 M/M at 160 hours.
    return {
        'kind': 'baseline',
        'title': '기준선 협의안',
        'note': '',
        'months': ['2026-10'],
        'hoursPerMonth': 160,
        'sourceRevision': 1,
        'sourceDate': '2026-10-14',
        'capturedAt': '2026-10-14T03:00:00Z',
        'tasks': [
            {
                'number': '1.1',
                'parentNumber': '',
                'title': '업무 A',
                'category': '구현',
                'milestone': False,
                'summary': False,
                'status': 'doing',
                'progress': 50,
                'start': '2026-10-05',
                'end': '2026-10-12',
                'days': 5,
                'role': '민수',
                'owner': '제품 책임',
                'deliverable': '검증 결과',
                'acceptance': '필수 검사 통과',
                'monthly': {'2026-10': {'minutes': 2400, 'unknown': False}},
            }
        ],
        'rows': [
            {
                'id': 'snapshot-links',
                'parentId': None,
                'title': '기준선 WBS',
                'role': '',
                'start': '',
                'end': '',
                'values': {'2026-10': 0},
                'rowKind': 'links',
                'taskIds': ['private-task-A'],
                'personId': None,
                'monthly': {},
            },
            {
                'id': 'snapshot-person',
                'parentId': None,
                'title': '민수',
                'role': '담당자',
                'start': '',
                'end': '',
                'values': {'2026-10': 250},
                'rowKind': 'person',
                'taskIds': [],
                'personId': 'private-person-p',
                'monthly': {'2026-10': {'minutes': 2400, 'unknown': False}},
            },
        ],
    }


# Reuse setup, not inherited test methods (the legacy suite still executes once).
class BaselineTests(PostgresTestCase):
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

    def create(self, data):
        response = self.owner.post(self.base, json={'id': str(uuid.uuid4()), 'data': data})
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    def test_full_board_and_document_writes_keep_two_million_byte_limit(self):
        document = baseline_data()
        for method, path, payload, status in [
            ('PUT', f'/api/state?workspace={self.workspace}', {'revision': 1, 'data': self.state['data']}, 200),
            ('POST', self.base, {'id': 'baseline', 'data': document}, 201),
            ('PUT', self.base + '/baseline', {'revision': 1, 'data': document}, 409),  # Baselines are immutable.
        ]:
            with self.subTest(method=method, path=path):
                body = json.dumps(payload).encode().ljust(2_000_000)
                headers = {'Content-Type': 'application/json'}
                response = self.owner.request(method, path, content=body, headers=headers)
                self.assertEqual(response.status_code, status, response.text)
                response = self.owner.request(method, path, content=body + b' ', headers=headers)
                self.assertEqual(response.status_code, 413, response.text)

    def test_baseline_create_is_final_idempotent_and_immutable_after_schedule_changes(self):
        body = {'id': str(uuid.uuid4()), 'data': baseline_data()}
        created = self.owner.post(self.base, json=body)
        self.assertEqual(created.status_code, 201, created.text)
        document = created.json()
        self.assertEqual(document['status'], 'final')
        path = self.base + '/' + document['id']
        original = self.owner.get(path).content
        board = copy.deepcopy(self.state['data'])
        board['name'] = '바뀐 현재 일정'
        self.assertEqual(
            self.owner.put(
                '/api/state', params={'workspace': self.workspace}, json={'revision': 1, 'data': board}
            ).status_code,
            200,
        )
        self.assertEqual(self.owner.get(path).content, original)
        self.assertEqual(self.owner.post(self.base, json=body).json(), document)
        for method, suffix, extra in [
            ('PUT', '', {'data': baseline_data()}),
            ('POST', '/undo', {}),
            ('POST', '/finalize', {'id': 'cannot-finalize'}),
        ]:
            response = self.owner.request(method, path + suffix, json={'revision': 1, **extra})
            self.assertEqual(response.status_code, 409, response.text)
            self.assertIn('기준선', response.text)
        renamed = baseline_data()
        renamed['title'] = '다른 이름'
        self.assertEqual(self.owner.put(path, json={'revision': 1, 'data': renamed}).status_code, 409)
        self.assertEqual(self.owner.get(path).content, original)
        self.assertEqual(len(self.owner.get(self.base).json()), 1)

    def test_baseline_public_payload_contains_snapshot_only_and_revokes(self):
        doc = self.create(baseline_data())
        path = self.base + '/' + doc['id']
        shared = self.owner.post(path + '/share', json={'revision': 1}).json()
        token = shared['shareUrl'].split('/')[-1]
        public = self.visitor.get('/api/document-shares/' + token)
        self.assertEqual(public.status_code, 200)
        for hidden in [
            'private-task-A',
            'private-person-p',
            self.workspace,
            'owner@example.com',
            self.state['data']['name'],
        ]:
            self.assertNotIn(hidden, public.text)
        self.assertEqual(public.json()['data']['tasks'], doc['data']['tasks'])
        self.assertEqual(public.json()['data']['rows'][1]['values'], {'2026-10': 250})
        self.assertIsNone(public.json()['data']['sourceRevision'])
        self.assertEqual(self.owner.request('DELETE', path + '/share', json={'revision': 1}).status_code, 200)
        self.assertEqual(self.visitor.get('/api/document-shares/' + token).status_code, 404)
        self.assertEqual(self.owner.request('DELETE', path, json={'revision': 1}).status_code, 200)
        self.assertEqual(self.owner.get(path).status_code, 404)

    def test_baseline_shared_quota_100_includes_legacy_documents_and_is_atomic(self):
        with self.app.state.db.connection() as db:
            db.cursor().executemany(
                'INSERT INTO moa_documents(id,workspace_id,status,data) VALUES (%s,%s,%s,%s)',
                [(f'old-{i}', self.workspace, 'draft', Jsonb(legacy_data())) for i in range(100)],
            )
        before = self.owner.get('/api/state', params={'workspace': self.workspace}).content
        response = self.owner.post(self.base, json={'id': 'over-count', 'data': baseline_data()})
        self.assertEqual(response.status_code, 400, response.text)
        self.assertIn('100개', response.text)
        self.assertEqual(len(self.owner.get(self.base).json()), 100)
        self.assertEqual(self.owner.get('/api/state', params={'workspace': self.workspace}).content, before)

    def test_baseline_actual_32_mib_budget_rejects_without_changing_existing_documents(self):
        from server.documents import DocumentData
        from server.storage import DOCUMENT_BYTES

        large = legacy_data()
        template = large['rows'][0]
        large['rows'] = [
            {**copy.deepcopy(template), 'id': f'r{i}', 'targetId': f't{i}', 'notes': 'x' * 4000} for i in range(200)
        ]
        large = DocumentData(**large).model_dump()
        with self.app.state.db.connection() as db:
            size = db.execute('SELECT octet_length(%s::jsonb::text) AS n', (Jsonb(large),)).fetchone()['n']
            count = DOCUMENT_BYTES // size
            self.assertLess(count, 100)
            for index in range(count):
                db.execute(
                    'INSERT INTO moa_documents(id,workspace_id,status,data) VALUES (%s,%s,%s,%s)',
                    (f'large-{index}', self.workspace, 'final', Jsonb(large)),
                )
            old = db.execute('SELECT id,revision,data_bytes FROM moa_documents ORDER BY id').fetchall()
            self.assertLessEqual(sum(row['data_bytes'] for row in old), DOCUMENT_BYTES)
        incoming = baseline_data()
        template = incoming['tasks'][0]
        incoming['tasks'] = [
            {**copy.deepcopy(template), 'number': f'1.{i + 1}', 'deliverable': 'a' * 1000, 'acceptance': 'b' * 1000}
            for i in range(600)
        ]
        incoming['rows'][0]['taskIds'] = [f'task-{i}' for i in range(600)]
        state = self.owner.get('/api/state', params={'workspace': self.workspace}).content
        response = self.owner.post(self.base, json={'id': 'over-bytes', 'data': incoming})
        self.assertEqual(response.status_code, 413, response.text)
        self.assertIn('32MB', response.text)
        with self.app.state.db.connection() as db:
            self.assertEqual(db.execute('SELECT id,revision,data_bytes FROM moa_documents ORDER BY id').fetchall(), old)
        self.assertEqual(self.owner.get('/api/state', params={'workspace': self.workspace}).content, state)

    def test_baseline_quota_applies_to_later_legacy_creates_and_parallel_retries(self):
        body = {'id': 'parallel', 'data': baseline_data()}
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda _: self.owner.post(self.base, json=body), range(4)))
        self.assertEqual([r.status_code for r in results], [201] * 4)
        with self.app.state.db.connection() as db:
            db.cursor().executemany(
                'INSERT INTO moa_documents(id,workspace_id,status,data) VALUES (%s,%s,%s,%s)',
                [(f'old-{i}', self.workspace, 'draft', Jsonb(legacy_data())) for i in range(99)],
            )
        self.assertEqual(self.owner.post(self.base, json={'id': 'old-extra', 'data': legacy_data()}).status_code, 400)
        self.assertEqual(self.owner.post(self.base, json=body).status_code, 201)
        self.assertEqual(len(self.owner.get(self.base).json()), 100)

    def test_baseline_rejects_extra_private_fields_notes_bad_links_dates_and_inconsistent_values(self):
        invalid = []
        for change in [
            lambda d: d.update(notes='hidden'),
            lambda d: d['tasks'][0].update(taskId='private-id'),
            lambda d: d['tasks'][0].update(notes='secret'),
            lambda d: d.update(note='secret'),
            lambda d: d['tasks'][0].update(start='2026-02-30'),
            lambda d: d['rows'][0].update(taskIds=[]),
            lambda d: d['rows'][1].update(values={'2026-10': 251}),
            lambda d: d.update(capturedAt='2026-10-14T00:00:00'),
            lambda d: d['tasks'][0].update(parentNumber='9.1'),
            lambda d: d['rows'][1]['monthly']['2026-10'].update(minutes=2400.001),
        ]:
            body = baseline_data()
            change(body)
            invalid.append(body)
        for body in invalid:
            response = self.owner.post(self.base, json={'id': str(uuid.uuid4()), 'data': body})
            self.assertIn(response.status_code, [400, 422], response.text)
        self.assertEqual(self.owner.get(self.base).json(), [])

    def test_baseline_cannot_be_read_or_created_by_shared_editors(self):
        doc = self.create(baseline_data())
        path = f'/api/workspaces/{self.workspace}'
        token = self.owner.post(path + '/share', json={}).json()['url'].split('/')[-1]
        self.owner.put(path + '/editor-password', json={'password': 'Test1234!'})
        self.assertEqual(
            self.visitor.post(
                path + '/editor-session', params={'share': token}, json={'password': 'Test1234!'}
            ).status_code,
            200,
        )
        for method, suffix, body in [
            ('GET', '', None),
            ('GET', '/' + doc['id'], None),
            ('POST', '', {'id': 'foreign', 'data': baseline_data()}),
            ('DELETE', '/' + doc['id'], {'revision': 1}),
        ]:
            response = self.visitor.request(method, self.base + suffix, json=body)
            self.assertEqual(response.status_code, 404, response.text)
        self.assertEqual(self.owner.get(self.base + '/' + doc['id']).json(), doc)

    def test_baseline_unknown_minutes_and_long_project_are_accepted_without_new_board_fields(self):
        body = baseline_data()
        body['months'].append('2030-10')
        body['rows'][0]['values']['2030-10'] = 0
        body['rows'][1]['monthly']['2026-10'] = {'minutes': 4800, 'unknown': True}
        body['rows'][1]['values'] = {'2030-10': 0}
        saved = self.create(body)
        self.assertEqual(saved['data'], body)
        self.assertEqual(self.owner.get('/api/state', params={'workspace': self.workspace}).json(), self.state)

    def test_baseline_zero_month_compatibility_is_distinct_from_unknown(self):
        body = baseline_data()
        body['rows'].append(
            {
                'id': 'empty-person',
                'parentId': None,
                'title': '지수',
                'role': '담당자',
                'start': '',
                'end': '',
                'values': {'2026-10': 0},
                'rowKind': 'person',
                'taskIds': [],
                'personId': 'private-q',
                'monthly': {},
            }
        )
        saved = self.create(body)
        self.assertEqual(saved['data']['rows'][2]['values'], {'2026-10': 0})
        body['rows'][2]['values'] = {}
        self.assertEqual(self.owner.post(self.base, json={'id': 'missing-zero', 'data': body}).status_code, 422)

import copy
import uuid
from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient

from seed_fixture import demo_board
from postgres_fixture import PostgresTestCase
from server.config import Settings
from server.product import create_app
from document_fixture import insert_document

ORIGIN = 'https://gantt.example.com'


def data(kind='wbs'):
    return {
        'kind': kind,
        'title': '고객 협의안',
        'note': '문서에만 있는 설명',
        'months': ['2026-10'],
        'hoursPerMonth': 160,
        'sourceRevision': 1,
        'sourceDate': '2026-09-30',
        'rows': [
            {
                'id': 'row-a',
                'targetId': 'task-a',
                'parentId': None,
                'title': '회원 기능',
                'role': '백엔드',
                'start': '',
                'end': '',
                'notes': '',
                'personId': 'private-person',
                'days': None,
                'taskIds': ['private-task'],
                'values': {'2026-10': 800},
                'source': {'title': '비공개 원본 이름', 'role': '', 'start': '', 'end': '', 'values': {'2026-10': 500}},
            }
        ],
    }


class DocumentTests(PostgresTestCase):
    def setUp(self):
        super().setUp()
        self.app = create_app(
            Settings(
                self.url, 'test-secret-' * 8, owner_password='test-owner-password', site_url=ORIGIN, rate_limits=False
            ),
        )
        self.owner = TestClient(self.app, base_url=ORIGIN, headers={'Origin': ORIGIN})
        self.owner.__enter__()
        self.addCleanup(self.owner.__exit__, None, None, None)
        self.assertEqual(self.owner.post('/api/auth/login', json={'password': 'test-owner-password'}).status_code, 200)
        self.state = self.owner.post('/api/workspaces', json={'name': '문서 검증', 'startDate': '2026-09-14'}).json()
        self.workspace = self.state['workspaceId']
        self.base = f'/api/workspaces/{self.workspace}/documents'
        self.visitor = TestClient(self.app, base_url=ORIGIN, headers={'Origin': ORIGIN})
        self.addCleanup(self.visitor.close)

    def create(self, body=None):
        return insert_document(self.app.state.db, self.workspace, body or data(), revision=1)

    def finalize(self, document):
        response = self.owner.post(
            f"{self.base}/{document['id']}/finalize", json={'revision': document['revision'], 'id': str(uuid.uuid4())}
        )
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    def test_snapshot_is_immutable_public_and_survives_schedule_and_draft_changes(self):
        draft = self.create(data('effort'))
        final = self.finalize(draft)
        path = self.base + '/' + final['id']
        shared = self.owner.post(path + '/share', json={'revision': 1}).json()
        token = shared['shareUrl'].split('/')[-1]
        public = self.visitor.get('/api/document-shares/' + token)
        self.assertEqual(public.status_code, 200, public.text)
        self.assertEqual(self.visitor.get('/api/document-shares/' + token + '/access').json(), {'ok': True})
        text = public.text
        for secret in ['private-person', 'private-task', '비공개 원본 이름', 'owner@example.com']:
            self.assertNotIn(secret, text)
        self.assertIsNone(public.json()['data']['sourceRevision'])
        self.assertEqual(public.json()['data']['rows'][0]['values']['2026-10'], 800)
        new = copy.deepcopy(draft['data'])
        new['title'] = '다음 협의안'
        self.assertEqual(
            self.owner.put(self.base + '/' + draft['id'], json={'revision': 1, 'data': new}).status_code, 409
        )
        board = copy.deepcopy(self.state['data'])
        board['name'] = '변경된 운영 일정'
        self.assertEqual(
            self.owner.put(
                '/api/state', params={'workspace': self.workspace}, json={'revision': 1, 'data': board}
            ).status_code,
            200,
        )
        self.assertEqual(self.visitor.get('/api/document-shares/' + token).json(), public.json())
        for route in ['', '/undo']:
            response = self.owner.request(
                'PUT' if route == '' else 'POST',
                path + route,
                json={'revision': 1, **({'data': new} if not route else {})},
            )
            self.assertEqual(response.status_code, 409)
        self.assertEqual(self.owner.request('DELETE', path + '/share', json={'revision': 1}).status_code, 200)
        self.assertEqual(self.visitor.get('/api/document-shares/' + token).status_code, 404)
        self.assertEqual(self.visitor.get('/api/document-shares/' + token + '/access').status_code, 404)

    def test_shared_schedule_editors_cannot_access_documents(self):
        document = self.create()
        path = f'/api/workspaces/{self.workspace}'
        token = self.owner.post(path + '/share', json={}).json()['url'].split('/')[-1]
        self.owner.put(path + '/editor-password', json={'password': 'Test1234!'})
        self.assertEqual(
            self.visitor.post(
                path + '/editor-session', params={'share': token}, json={'password': 'Test1234!'}
            ).status_code,
            200,
        )
        self.assertTrue(
            self.visitor.get('/api/state', params={'workspace': self.workspace, 'share': token}).json()['access'][
                'canEdit'
            ]
        )
        self.assertEqual(self.visitor.get(self.base, params={'share': token}).status_code, 404)
        self.assertEqual(
            self.visitor.get(self.base).json(), self.visitor.get('/api/workspaces/nonexistent/documents').json()
        )
        self.assertEqual(self.visitor.get(self.base + '/' + document['id']).status_code, 404)
        self.assertEqual(self.visitor.post(self.base, json={'id': str(uuid.uuid4()), 'data': data()}).status_code, 404)
        self.assertEqual(
            self.visitor.put(self.base + '/' + document['id'], json={'revision': 1, 'data': data()}).status_code,
            404,
        )
        self.assertEqual(
            self.visitor.post(
                self.base + '/' + document['id'] + '/finalize', json={'revision': 1, 'id': str(uuid.uuid4())}
            ).status_code,
            404,
        )

    def test_validate_cycles_dates_units_bounds_and_unknown_fields(self):
        invalid = []
        body = data()
        body['rows'][0]['parentId'] = 'row-a'
        invalid.append(body)
        body = data()
        body['rows'][0]['values']['2026-10'] = 0.8
        invalid.append(body)
        body = data()
        body['rows'][0]['values']['2026-10'] = -1
        invalid.append(body)
        body = data()
        body['rows'][0]['start'] = '2026-02-30'
        invalid.append(body)
        body = data()
        body['rows'][0]['ownerId'] = 'victim'
        invalid.append(body)
        body = data()
        body['months'] = ['2026-10', '2026-10']
        invalid.append(body)
        body = data()
        body['hoursPerMonth'] = 0
        invalid.append(body)
        body = data()
        body['rows'][0]['source']['start'] = 'not-a-date'
        invalid.append(body)
        body = data()
        body['rows'][0]['id'] = '__proto__'
        invalid.append(body)
        for body in invalid:
            response = self.owner.post(self.base, json={'id': str(uuid.uuid4()), 'data': body})
            self.assertIn(response.status_code, [400, 422], response.text)
        self.assertEqual(self.owner.get(self.base).json(), [])

    def test_parallel_create_retries_preserve_preexisting_document(self):
        document = self.create()
        body = {'id': document['id'], 'data': document['data']}
        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(lambda _: self.owner.post(self.base, json=body), range(8)))
        self.assertTrue(all(r.status_code == 201 for r in results), [r.text for r in results])
        self.assertEqual(len(self.owner.get(self.base).json()), 1)
        self.assertTrue(all(r.json() == document for r in results))

    def test_draft_cannot_publish_and_deleted_document_revokes_link(self):
        draft = self.create()
        path = self.base + '/' + draft['id']
        self.assertEqual(self.owner.post(path + '/share', json={'revision': 1}).status_code, 400)
        final = self.finalize(draft)
        path = self.base + '/' + final['id']
        token = self.owner.post(path + '/share', json={'revision': 1}).json()['shareUrl'].split('/')[-1]
        self.assertEqual(self.owner.request('DELETE', path, json={'revision': 1}).status_code, 200)
        self.assertEqual(self.visitor.get('/api/document-shares/' + token).status_code, 404)
        self.assertEqual(self.visitor.get('/api/document-shares/' + token + '/access').status_code, 404)
        self.assertEqual(self.visitor.get('/api/document-shares/한글').status_code, 404)

    def test_workload_metadata_is_validated_without_changing_dates(self):
        board = demo_board()
        path = '/api/state?workspace=' + self.workspace
        initial = self.owner.put(path, json={'revision': 1, 'data': board}).json()
        board['people'][0]['dailyMinutes'] = 360
        for task in board['tasks']:
            task['load'] = {person: 50 for person in task['assigneeIds']}
        response = self.owner.put(path, json={'revision': initial['revision'], 'data': board})
        self.assertEqual(response.status_code, 200, response.text)
        saved = response.json()
        self.assertEqual(saved['schedule'], initial['schedule'])
        invalid = []
        for minutes in [0, 1441, True, 2.5]:
            item = copy.deepcopy(board)
            item['people'][0]['dailyMinutes'] = minutes
            invalid.append(item)
        for ratio in [0, 101, True, 12.5, '50']:
            item = copy.deepcopy(board)
            item['tasks'][0]['load'][item['tasks'][0]['assigneeIds'][0]] = ratio
            invalid.append(item)
        item = copy.deepcopy(board)
        item['tasks'][0]['load']['missing'] = 50
        invalid.append(item)
        for item in invalid:
            result = self.owner.put(path, json={'revision': saved['revision'], 'data': item})
            self.assertEqual(result.status_code, 400, result.text)
        self.assertEqual(self.owner.get(path).json()['data'], saved['data'])

    def test_dictionary_fields_round_trip_snapshot_and_legacy_records(self):
        body = data()
        body['rows'][0].update(owner='제품 담당', deliverable='검증 가능한 결과물', acceptance='필수 시나리오 통과')
        draft = self.create(body)
        final = self.finalize(draft)
        self.assertEqual(final['data']['rows'][0]['acceptance'], '필수 시나리오 통과')
        shared = self.owner.post(self.base + '/' + final['id'] + '/share', json={'revision': 1}).json()
        public = self.visitor.get('/api/document-shares/' + shared['shareUrl'].split('/')[-1]).json()
        self.assertEqual(public['data']['rows'][0]['deliverable'], '검증 가능한 결과물')
        invalid = data()
        invalid['rows'][0]['acceptance'] = 'x' * 1001
        self.assertEqual(self.owner.post(self.base, json={'id': str(uuid.uuid4()), 'data': invalid}).status_code, 422)
        # Old immutable snapshots omit the new optional fields and must stay byte-for-byte stable.
        with self.app.state.db.connection() as db:
            db.execute(
                "UPDATE moa_documents SET data=jsonb_set(data, '{rows,0}', (data->'rows'->0)-'owner'-'deliverable'-'acceptance') WHERE id=%s",
                (final['id'],),
            )
        old = self.owner.get(self.base + '/' + final['id']).json()
        self.assertNotIn('deliverable', old['data']['rows'][0])
        self.assertEqual(self.owner.get(self.base + '/' + final['id']).json(), old)

    def test_workspace_byte_quota_covers_finalize_atomically(self):
        from unittest.mock import patch

        draft = self.create()
        path = self.base + '/' + draft['id']
        with self.app.state.db.connection() as db:
            size = db.execute('SELECT data_bytes FROM moa_documents WHERE id=%s', (draft['id'],)).fetchone()[
                'data_bytes'
            ]
        with patch('server.storage.DOCUMENT_BYTES', size + 1):
            self.assertEqual(
                self.owner.post(path + '/finalize', json={'revision': 1, 'id': 'final-too-much'}).status_code, 413
            )
            self.assertEqual(self.owner.get(path).json(), draft)
            self.assertEqual(len(self.owner.get(self.base).json()), 1)

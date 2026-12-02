"""Stage 0 must round-trip old/new boards without scheduling or data changes."""

import copy
import json

from fastapi.testclient import TestClient

from postgres_fixture import PostgresTestCase
from unified_work_fixture import contract_cases, legacy_cases
from server.config import Settings
from server.product import create_app
from server.scheduler import schedule, validate

ORIGIN = 'https://moa.example.com'


def canonical_bytes(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()


class UnifiedWorkContractTests(PostgresTestCase):
    def setUp(self):
        super().setUp()
        self.app = create_app(
            Settings(
                self.url,
                'contract-secret-' * 8,
                owner_password='test-owner-password',
                site_url=ORIGIN,
                rate_limits=False,
            ),
        )
        self.client = TestClient(self.app, base_url=ORIGIN, headers={'Origin': ORIGIN})
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        self.assertEqual(self.client.post('/api/auth/login', json={'password': 'test-owner-password'}).status_code, 200)
        response = self.client.post('/api/workspaces', json={'name': 'Contract', 'startDate': '2026-09-14'})
        self.assertEqual(response.status_code, 201, response.text)
        self.initial = response.json()
        self.workspace = self.initial['workspaceId']
        self.path = '/api/state?workspace=' + self.workspace

    def save(self, data, revision):
        return self.client.put(self.path, json={'data': data, 'revision': revision})

    def test_legacy_save_read_and_json_backup_keep_pre_extension_schedule_bytes(self):
        revision = self.initial['revision']
        for fixture in legacy_cases():
            with self.subTest(fixture=fixture['id']):
                # The backup format is the raw board JSON (saveBoardBackup).
                restored = json.loads(json.dumps(fixture['board'], ensure_ascii=False))
                original = canonical_bytes(restored)
                expected = canonical_bytes(fixture['schedule'])
                self.assertIs(validate(restored), restored)
                self.assertEqual(canonical_bytes(schedule(restored)), expected)
                self.assertEqual(canonical_bytes(restored), original)
                saved = self.save(restored, revision)
                self.assertEqual(saved.status_code, 200, saved.text)
                fetched = self.client.get(self.path)
                self.assertEqual(fetched.status_code, 200)
                for state in (saved.json(), fetched.json()):
                    self.assertEqual(canonical_bytes(state['data']), original)
                    self.assertEqual(canonical_bytes(state['schedule']), expected)
                revision = fetched.json()['revision']

    def test_extended_contract_round_trips_on_owner_and_shared_reads_without_rescheduling(self):
        token = self.client.post(f'/api/workspaces/{self.workspace}/share', json={}).json()['url'].rsplit('/', 1)[1]
        guest = TestClient(self.app, base_url=ORIGIN)
        self.addCleanup(guest.close)
        revision = self.initial['revision']
        for case in contract_cases()['valid']:
            with self.subTest(case=case['name']):
                data = case['data']
                flat = copy.deepcopy(data)
                flat.pop('hoursPerMonth')
                for task in flat['tasks']:
                    for field in ('parentId', 'owner', 'deliverable', 'acceptance', 'milestone'):
                        task.pop(field, None)
                    if task['duration'] == 0:
                        task['duration'] = None
                expected = canonical_bytes(schedule(validate(flat)))
                original = canonical_bytes(data)
                saved = self.save(data, revision)
                self.assertEqual(saved.status_code, 200, saved.text)
                for response in (saved, self.client.get(self.path), guest.get(self.path + '&share=' + token)):
                    self.assertEqual(response.status_code, 200, response.text)
                    self.assertEqual(canonical_bytes(response.json()['data']), original)
                    self.assertEqual(canonical_bytes(response.json()['schedule']), expected)
                revision = saved.json()['revision']

    def test_invalid_contract_is_400_and_never_changes_data_revision_or_history(self):
        valid = contract_cases()['valid'][0]['data']
        saved = self.save(valid, self.initial['revision'])
        self.assertEqual(saved.status_code, 200, saved.text)
        before = self.client.get(self.path).json()
        for case in contract_cases()['invalid']:
            with self.subTest(case=case['name']):
                response = self.save(case['data'], before['revision'])
                self.assertEqual(response.status_code, 400, response.text)
                self.assertEqual(response.json()['error'], case['message'])
                self.assertEqual(self.client.get(self.path).json(), before)

    def test_undo_restores_optional_field_absence_and_original_schedule(self):
        fixture = legacy_cases()[0]
        first = self.save(fixture['board'], self.initial['revision'])
        self.assertEqual(first.status_code, 200, first.text)
        second = self.save(contract_cases()['valid'][0]['data'], first.json()['revision'])
        self.assertEqual(second.status_code, 200, second.text)
        undone = self.client.post('/api/undo?workspace=' + self.workspace, json={'revision': second.json()['revision']})
        self.assertEqual(undone.status_code, 200, undone.text)
        self.assertEqual(canonical_bytes(undone.json()['data']), canonical_bytes(fixture['board']))
        self.assertEqual(canonical_bytes(undone.json()['schedule']), canonical_bytes(fixture['schedule']))

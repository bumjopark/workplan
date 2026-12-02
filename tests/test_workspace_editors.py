"""Shared passwords grant bounded workspace editing, never account ownership."""

import copy
import unittest
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from unittest.mock import patch

from fastapi.testclient import TestClient

from postgres_fixture import PostgresTestCase
from server.auth import token_hash
from server.config import Settings
from server.passwords import verify_password
from server.product import create_app

ORIGIN = 'https://gantt.example.com'
PASSWORD = 'Team26!!'


class WorkspaceEditorTests(PostgresTestCase):
    def client(self):
        # The owner TestClient owns lifespan; visitors share its database pool.
        client = TestClient(self.app, base_url=ORIGIN, headers={'Origin': ORIGIN})
        self.addCleanup(client.close)
        return client

    def network(self, address):
        client = TestClient(
            self.app,
            base_url=ORIGIN,
            client=(address, 50000),
            headers={'Origin': ORIGIN},
        )
        self.addCleanup(client.close)
        return client

    def setUp(self):
        super().setUp()
        self.app = create_app(
            Settings(
                self.url, 'test-secret-' * 8, owner_password='test-owner-password', site_url=ORIGIN, rate_limits=False
            ),
        )
        self.owner = self.client()
        self.owner.__enter__()
        self.addCleanup(self.owner.__exit__, None, None, None)
        self.make_workspace(self.owner)
        self.viewer = self.client()

    def make_workspace(self, client):
        self.assertEqual(client.post('/api/auth/login', json={'password': 'test-owner-password'}).status_code, 200)
        self.state = client.post('/api/workspaces', json={'name': 'Shared team', 'startDate': '2026-09-14'}).json()
        self.workspace = self.state['workspaceId']
        self.path = f'/api/workspaces/{self.workspace}'
        self.token = client.post(self.path + '/share', json={}).json()['url'].split('/')[-1]
        self.params = {'workspace': self.workspace, 'share': self.token}

    def configure(self, password=PASSWORD):
        result = self.owner.put(self.path + '/editor-password', json={'password': password})
        self.assertEqual(result.status_code, 200, result.text)

    def unlock(self, client=None, password=PASSWORD, status=200):
        result = (client or self.viewer).post(
            self.path + '/editor-session', params={'share': self.token}, json={'password': password}
        )
        self.assertEqual(result.status_code, status, result.text)
        return result

    def state_for(self, client=None, **kwargs):
        return (client or self.viewer).get('/api/state', params=self.params, **kwargs)

    def save(self, client, state, name):
        data = copy.deepcopy(state['data'])
        data['name'] = name
        return client.put(
            '/api/state', params=self.params, json={'revision': state['revision'], 'data': data, 'description': name}
        )

    def test_default_read_only_and_owner_only_configuration(self):
        public = self.state_for().json()
        self.assertFalse(public['access']['canEdit'])
        self.assertFalse(public['access']['canUnlock'])
        self.assertEqual(public['history'], [])
        self.unlock(status=403)
        self.assertEqual(self.viewer.put(self.path + '/editor-password', json={'password': PASSWORD}).status_code, 401)
        self.configure()
        self.assertTrue(self.state_for().json()['access']['canUnlock'])
        self.assertTrue(self.owner.get(self.path + '/share').json()['editorPasswordSet'])
        self.assertFalse(self.state_for().json()['access']['canEdit'])

    def test_eight_character_password_cookie_hashes_edit_and_undo_without_login(self):
        self.configure()
        response = self.unlock()
        cookie = response.headers['set-cookie']
        for flag in ('__Host-moa_edit_', 'Secure', 'HttpOnly', 'SameSite=lax', 'Path=/', 'Max-Age=2592000'):
            self.assertIn(flag, cookie)
        token = next(iter(self.viewer.cookies.values()))
        with self.app.state.db.connection() as db:
            row = db.execute('SELECT edit_password_hash FROM moa_workspaces WHERE id=%s', (self.workspace,)).fetchone()
            self.assertTrue(row['edit_password_hash'].startswith('$argon2id$'))
            self.assertNotIn(PASSWORD, row['edit_password_hash'])
            session = db.execute('SELECT token_hash FROM moa_editor_sessions').fetchone()
            self.assertEqual(session['token_hash'], token_hash(token))
            self.assertNotEqual(session['token_hash'], token)
        state = self.state_for().json()
        self.assertTrue(state['access']['canEdit'])
        self.assertFalse(state['access']['isOwner'])
        self.assertFalse(state['access']['canShare'])
        self.assertNotIn('edit_password_hash', str(state))
        self.assertNotIn(PASSWORD, str(state))
        self.assertIsNone(self.viewer.get('/api/session').json()['user'])
        self.assertEqual(self.viewer.get('/api/workspaces').status_code, 401)
        saved = self.save(self.viewer, state, 'Guest edit')
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(len(saved.json()['history']), 1)
        restored = self.viewer.post('/api/undo', params=self.params, json={'revision': saved.json()['revision']})
        self.assertEqual(restored.status_code, 200)
        self.assertEqual(restored.json()['data'], state['data'])

    def test_draft_namespace_is_session_bound_noncredential_and_revoked(self):
        self.configure()
        self.unlock()
        first = self.state_for()
        scope = first.json()['access']['draftScope']
        self.assertEqual(len(scope), 64)
        self.assertEqual(self.state_for().json()['access']['draftScope'], scope)
        other = self.client()
        self.unlock(other)
        second = self.state_for(other, headers={'If-None-Match': first.headers['etag']})
        self.assertEqual(second.status_code, 200)
        self.assertNotEqual(second.json()['access']['draftScope'], scope)
        unauthenticated = self.client()
        cookie = next(iter(self.viewer.cookies.keys()))
        unauthenticated.cookies.set(cookie, scope)
        self.assertFalse(self.state_for(unauthenticated).json()['access']['canEdit'])
        self.assertIsNone(self.state_for(unauthenticated).json()['access']['draftScope'])
        self.configure('Changed26!')
        revoked = self.state_for(headers={'If-None-Match': first.headers['etag']})
        self.assertEqual(revoked.status_code, 200)
        self.assertIsNone(revoked.json()['access']['draftScope'])
        self.unlock(password='Changed26!')
        self.assertNotEqual(self.state_for().json()['access']['draftScope'], scope)

    def test_wrong_password_invalid_link_and_password_policy(self):
        self.assertEqual(self.owner.put(self.path + '/editor-password', json={'password': 'Short7!'}).status_code, 400)
        self.assertEqual(self.owner.put(self.path + '/editor-password', json={'password': 'a' * 129}).status_code, 422)
        self.configure()
        self.unlock(password='Wrong26!', status=401)
        for share in ('한글', 'invalid', ''):
            result = self.viewer.post(
                self.path + '/editor-session', params={'share': share}, json={'password': PASSWORD}
            )
            self.assertEqual(result.status_code, 404)
        self.assertFalse(self.state_for().json()['access']['canEdit'])
        with self.app.state.db.connection() as db:
            self.assertEqual(db.execute('SELECT count(*) AS n FROM moa_editor_sessions').fetchone()['n'], 0)

    def test_rotation_and_disabling_invalidate_cached_state_and_copied_sessions(self):
        self.configure()
        self.unlock()
        copied = self.client()
        copied.cookies.update(self.viewer.cookies)
        previous = self.state_for()
        etag = previous.headers['etag']
        self.assertEqual(self.state_for(headers={'If-None-Match': etag}).status_code, 304)
        self.configure('Changed26!')
        revoked = self.state_for(headers={'If-None-Match': etag})
        self.assertEqual(revoked.status_code, 200)
        self.assertFalse(revoked.json()['access']['canEdit'])
        self.assertFalse(self.state_for(copied).json()['access']['canEdit'])
        self.assertEqual(self.save(copied, previous.json(), 'Denied').status_code, 404)
        self.unlock(password=PASSWORD, status=401)
        self.unlock(password='Changed26!')
        response = self.owner.request('DELETE', self.path + '/editor-password', json={})
        self.assertEqual(response.status_code, 200)
        state = self.state_for().json()
        self.assertFalse(state['access']['canEdit'])
        self.assertFalse(state['access']['canUnlock'])
        self.assertEqual(self.owner.get('/api/state', params={'workspace': self.workspace}).status_code, 200)

    def test_share_rotation_and_revocation_revoke_guest_writes(self):
        self.configure()
        self.unlock()
        original = self.state_for().json()
        self.token = self.owner.post(self.path + '/share', json={}).json()['url'].split('/')[-1]
        self.assertEqual(self.state_for().status_code, 404)
        self.params['share'] = self.token
        self.assertFalse(self.state_for().json()['access']['canEdit'])
        self.assertEqual(self.save(self.viewer, original, 'Denied').status_code, 404)
        self.unlock()
        self.assertEqual(self.owner.request('DELETE', self.path + '/share', json={}).status_code, 200)
        self.assertEqual(self.state_for().status_code, 404)
        self.assertEqual(self.save(self.viewer, original, 'Denied').status_code, 404)

    def test_browser_lock_and_expiry_do_not_change_another_browser(self):
        self.configure()
        self.unlock()
        other = self.client()
        self.unlock(other)
        self.assertEqual(self.viewer.request('DELETE', self.path + '/editor-session', json={}).status_code, 200)
        self.assertFalse(self.state_for().json()['access']['canEdit'])
        self.assertTrue(self.state_for(other).json()['access']['canEdit'])
        self.assertEqual(len(self.viewer.cookies), 0)
        with self.app.state.db.connection() as db:
            db.execute("UPDATE moa_editor_sessions SET expires_at=now()-interval '1 second'")
        self.assertFalse(self.state_for(other).json()['access']['canEdit'])
        self.app.state.db.cleanup()
        with self.app.state.db.connection() as db:
            self.assertEqual(db.execute('SELECT count(*) AS n FROM moa_editor_sessions').fetchone()['n'], 0)

    def test_editor_has_no_account_admin_sharing_or_cross_workspace_authority(self):
        self.configure()
        self.unlock()
        params = self.params.copy()
        workspace = self.workspace
        self.assertEqual(self.viewer.get(self.path + '/share').status_code, 401)
        self.assertEqual(self.viewer.post(self.path + '/share', json={}).status_code, 401)
        self.assertEqual(self.viewer.request('DELETE', self.path + '/share', json={}).status_code, 401)
        self.assertEqual(self.viewer.get('/api/admin/users').status_code, 404)
        self.assertEqual(
            self.viewer.post('/api/workspaces', json={'name': 'No', 'startDate': '2026-09-14'}).status_code, 401
        )
        self.assertEqual(self.viewer.get('/api/state', params={'workspace': workspace}).status_code, 404)
        other_owner = self.client()
        self.make_workspace(other_owner)
        self.assertFalse(self.state_for().json()['access']['canEdit'])
        self.assertEqual(self.save(self.viewer, self.state, 'Denied').status_code, 404)
        self.assertEqual(
            self.viewer.put(
                '/api/state',
                params={'workspace': self.workspace, 'share': params['share']},
                json={'revision': 1, 'data': self.state['data']},
            ).status_code,
            404,
        )
        self.assertTrue(self.viewer.get('/api/state', params=params).json()['access']['canEdit'])

    def test_simultaneous_editors_conflict_instead_of_overwriting(self):
        self.configure()
        self.unlock()
        other = self.client()
        self.unlock(other)
        state = self.state_for().json()
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(
                pool.map(lambda item: self.save(item[0], state, item[1]), [(self.viewer, 'First'), (other, 'Second')])
            )
        self.assertEqual(sorted(r.status_code for r in results), [200, 409])
        conflict = next(r.json()['state'] for r in results if r.status_code == 409)
        self.assertTrue(conflict['access']['canEdit'])
        self.assertEqual(conflict['revision'], state['revision'] + 1)
        self.assertEqual(self.state_for().json()['data'], conflict['data'])
        self.assertEqual(
            self.viewer.post('/api/undo', params=self.params, json={'revision': state['revision']}).status_code, 409
        )

    def test_multiple_workspaces_keep_separate_browser_grants_and_space_deletion_cascades(self):
        self.configure()
        self.unlock()
        first_params = self.params.copy()
        first_path = self.path
        other_owner = self.client()
        self.make_workspace(other_owner)
        self.assertEqual(
            other_owner.put(self.path + '/editor-password', json={'password': 'Separate26!'}).status_code, 200
        )
        self.unlock(password=PASSWORD, status=401)
        self.unlock(password='Separate26!')
        self.assertEqual(len(self.viewer.cookies), 2)
        self.assertTrue(self.viewer.get('/api/state', params=first_params).json()['access']['canEdit'])
        self.viewer.request('DELETE', first_path + '/editor-session', json={})
        self.assertFalse(self.viewer.get('/api/state', params=first_params).json()['access']['canEdit'])
        self.assertTrue(self.state_for().json()['access']['canEdit'])
        self.assertEqual(other_owner.request('DELETE', self.path, json={'name': 'Shared team'}).status_code, 200)
        self.assertEqual(self.state_for().status_code, 404)
        with self.app.state.db.connection() as db:
            self.assertEqual(db.execute('SELECT count(*) AS n FROM moa_editor_sessions').fetchone()['n'], 0)

    def test_password_rotation_during_verification_cannot_issue_old_access(self):
        self.configure()

        def verify_and_rotate(encoded, password):
            matched = verify_password(encoded, password)
            self.configure('Replacement26!')
            return matched

        with patch('server.workspace_editors.verify_password', side_effect=verify_and_rotate):
            self.unlock(status=401)
        self.assertFalse(self.state_for().json()['access']['canEdit'])
        self.unlock(password='Replacement26!')

    def test_rate_limit_and_origin_guards(self):
        self.configure()
        self.app.state.settings = replace(self.app.state.settings, rate_limits=True)
        for _ in range(10):
            self.unlock(password='Bad password', status=401)
        self.unlock(status=429)
        response = self.viewer.post(
            self.path + '/editor-session',
            params={'share': self.token},
            json={'password': PASSWORD},
            headers={'Origin': 'https://elsewhere.example'},
        )
        self.assertEqual(response.status_code, 403)
        with self.app.state.db.connection() as db:
            db.execute('DELETE FROM moa_rate_limits')
        self.unlock()
        for _ in range(3):
            self.unlock()
        with self.app.state.db.connection() as db:
            self.assertEqual(db.execute('SELECT count(*) AS n FROM moa_editor_sessions').fetchone()['n'], 1)

    def test_invalid_share_tokens_do_not_spend_workspace_password_budget(self):
        from server.auth import digest

        self.configure()
        self.app.state.settings = replace(self.app.state.settings, rate_limits=True)
        for _ in range(12):
            response = self.viewer.post(
                self.path + '/editor-session', params={'share': 'fake'}, json={'password': 'wrong'}
            )
            self.assertEqual(response.status_code, 404)
        with self.app.state.db.connection() as db:
            version = db.execute('SELECT edit_version FROM moa_workspaces WHERE id=%s', (self.workspace,)).fetchone()
            key = digest(
                self.app.state.settings.auth_secret, f"editor-workspace:{self.workspace}:{version['edit_version']}"
            )
            self.assertIsNone(db.execute('SELECT count FROM moa_rate_limits WHERE key=%s', (key,)).fetchone())
        self.unlock()
        with self.app.state.db.connection() as db:
            self.assertIsNone(db.execute('SELECT count FROM moa_rate_limits WHERE key=%s', (key,)).fetchone())

    def test_rotating_link_and_password_restores_editing_after_workspace_budget_is_spent(self):
        self.configure()
        self.app.state.settings = replace(self.app.state.settings, rate_limits=True)

        for host in range(1, 11):
            attacker = self.network(f'198.51.100.{host}')
            for _ in range(10):
                self.unlock(attacker, password='Wrong password', status=401)
        visitor = self.network('203.0.113.9')
        self.unlock(visitor, status=429)
        # The owner's recovery: a new link and password get a fresh failure budget.
        self.token = self.owner.post(self.path + '/share', json={}).json()['url'].split('/')[-1]
        self.configure('Replacement26!')
        self.unlock(visitor, password='Replacement26!')

    def test_rotating_access_restores_editing_for_coworkers_on_a_limited_ip(self):
        self.app.state.settings = replace(self.app.state.settings, rate_limits=True)
        for index, rotation in enumerate(('password', 'link', 'both')):
            with self.subTest(rotation=rotation):
                self.configure()
                mistaken = self.network(f'198.51.100.{25 + index}')
                coworker = self.network(f'198.51.100.{25 + index}')
                for _ in range(10):
                    self.unlock(mistaken, password='Wrong password', status=401)
                self.unlock(coworker, status=429)
                self.unlock(self.network('198.51.100.200'))
                previous_token = self.token
                password = PASSWORD
                if rotation in ('password', 'both'):
                    password = 'Replacement26!'
                    self.configure(password)
                if rotation in ('link', 'both'):
                    self.token = self.owner.post(self.path + '/share', json={}).json()['url'].split('/')[-1]
                    invalid = coworker.post(
                        self.path + '/editor-session',
                        params={'share': previous_token},
                        json={'password': password},
                    )
                    self.assertEqual(invalid.status_code, 404)
                self.unlock(coworker, password=password)
                self.assertTrue(
                    coworker.get('/api/state', params={'workspace': self.workspace, 'share': self.token}).json()[
                        'access'
                    ]['canEdit']
                )
                # Rotation renews this workspace's budget, not unlimited guesses.
                for _ in range(10):
                    self.unlock(mistaken, password='Wrong password', status=401)
                self.unlock(coworker, password=password, status=429)

    def test_rotating_access_does_not_clear_the_global_ip_request_limit(self):
        self.configure()
        self.app.state.settings = replace(self.app.state.settings, rate_limits=True)
        visitor = self.network('198.51.100.25')
        # Invalid links never spend workspace budgets, but still count as IP traffic.
        for _ in range(300):
            response = visitor.post(
                self.path + '/editor-session', params={'share': 'fake'}, json={'password': 'Wrong password'}
            )
            self.assertEqual(response.status_code, 404)
        self.token = self.owner.post(self.path + '/share', json={}).json()['url'].split('/')[-1]
        self.configure('Replacement26!')
        self.unlock(visitor, password='Replacement26!', status=429)
        self.unlock(self.network('198.51.100.26'), password='Replacement26!')

    def test_inflight_failure_does_not_lock_the_rotated_password(self):
        self.configure()
        self.app.state.settings = replace(self.app.state.settings, rate_limits=True)
        visitor = self.network('198.51.100.25')
        for _ in range(9):
            self.unlock(visitor, password='Wrong password', status=401)

        def fail_while_owner_rotates(encoded, password):
            self.configure('Replacement26!')
            return False

        with patch('server.workspace_editors.verify_password', side_effect=fail_while_owner_rotates):
            self.unlock(visitor, password='Wrong password', status=401)
        self.unlock(visitor, password='Replacement26!')


if __name__ == '__main__':
    unittest.main()

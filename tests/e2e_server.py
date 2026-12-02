"""Product browser tests with a disposable PostgreSQL."""

from pathlib import Path
import sys
import os

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import uvicorn
from fastapi import APIRouter, Request
from server.config import Settings
from server.product import create_app
from server.auth import require_user
from server.documents import owner_access
from document_fixture import insert_document
from seed_fixture import oversized_legacy_board
from seed_fixture import demo_board
from psycopg.types.json import Jsonb
from postgres_fixture import temporary_postgres

port = int(os.environ.get("MOA_TEST_PORT", "8110"))

with temporary_postgres() as url:
    app = create_app(
        Settings(
            url,
            'browser-test-secret-' * 4,
            'selfhost-test-password',
            site_url=f'http://127.0.0.1:{port}',
            rate_limits=False,
        )
    )

    router = APIRouter()

    @router.post('/__test/documents', status_code=201)
    async def documents_fixture(request: Request):
        body = await request.json()
        with app.state.db.connection() as db:
            owner_access(db, request, body['workspace'], True)
        return insert_document(
            app.state.db,
            body['workspace'],
            body['data'],
            identifier=body.get('id'),
            revision=body.get('revision', 3),
            status=body.get('status', 'draft'),
            share_token=body.get('shareToken'),
        )

    @router.post('/__test/legacy-state/{workspace}')
    def legacy_state(workspace: str, request: Request):
        owner = require_user(request)
        with app.state.db.connection() as db:
            db.execute(
                'UPDATE moa_workspaces SET data=%s,revision=revision+1 WHERE id=%s AND owner_id=%s',
                (Jsonb(oversized_legacy_board()), workspace, owner['id']),
            )
        return {'ok': True}

    @router.post('/__test/schedule')
    def schedule_fixture(request: Request):
        owner = require_user(request)
        with app.state.db.connection() as db:
            db.execute(
                "INSERT INTO moa_workspaces(id,owner_id,kind,data) VALUES ('schedule-test',%s,'personal',%s) ON CONFLICT(id) DO NOTHING",
                (owner['id'], Jsonb(demo_board())),
            )
        return {'ok': True}

    # The product's SPA fallback must remain last in this disposable harness.
    app.router.routes[0:0] = router.routes
    uvicorn.run(app, host='127.0.0.1', port=port, access_log=False)

"""Only the owner manages the password; a shared-link visitor can unlock editing."""

import hmac
import secrets

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict

from .auth import client_ip, current_user, digest, rate_limit, require_user, token_hash
from .passwords import Password, hash_password, verify_password
from .workspace_access import (
    editor_cookie_name,
    invalidate_editors,
    locked_workspace,
    permission,
    shared_link,
    workspace_row,
)

router = APIRouter(prefix='/api/workspaces')
SESSION_SECONDS = 30 * 86400


class EditorPassword(BaseModel):
    model_config = ConfigDict(extra='forbid')
    password: Password


@router.put('/{workspace}/editor-password')
def set_editor_password(workspace: str, body: EditorPassword, request: Request):
    user = require_user(request)
    rate_limit(request, 'editor-password:' + user['id'], 20, 900)
    database = request.app.state.db
    with database.connection() as db:
        permission(workspace_row(db, workspace), user)
    if hmac.compare_digest(request.app.state.settings.owner_password.encode(), body.password.encode()):
        raise HTTPException(400, '소유자 비밀번호와 다른 편집 비밀번호를 사용해 주세요.')
    encoded = hash_password(body.password)
    with database.connection() as db:
        row = locked_workspace(db, workspace)
        permission(row, user)
        db.execute('UPDATE moa_workspaces SET edit_password_hash=%s WHERE id=%s', (encoded, workspace))
        invalidate_editors(db, workspace)
    return {'editorPasswordSet': True}


@router.delete('/{workspace}/editor-password')
def disable_editor_password(workspace: str, request: Request):
    user = require_user(request)
    with request.app.state.db.connection() as db:
        row = locked_workspace(db, workspace)
        permission(row, user)
        db.execute('UPDATE moa_workspaces SET edit_password_hash=NULL WHERE id=%s', (workspace,))
        invalidate_editors(db, workspace)
    return {'editorPasswordSet': False}


@router.post('/{workspace}/editor-session')
def unlock_editor(workspace: str, body: EditorPassword, request: Request, share: str):
    ip = client_ip(request)
    rate_limit(request, 'editor-ip:' + ip, 300, 900)
    database, user = request.app.state.db, current_user(request)
    with database.connection() as db:
        row = workspace_row(db, workspace)
        access = permission(row, user, share, db=db)
        if not shared_link(row, share) or not access['canUnlock']:
            raise HTTPException(403, '지금은 비밀번호로 편집할 수 없어요. 소유자에게 공유 설정을 확인해 주세요.')
        version = access['editAccessVersion']
    # Check the current shared link before either workspace failure budget.
    # Rotating access renews both budgets, including for coworkers sharing an IP.
    # The global IP traffic limit above remains independent of access rotation.
    failure_key = f"editor-failure:{workspace}:{row['edit_version']}:{ip}"
    rate_limit(request, failure_key, 10, 900, charge=False)
    workspace_failure = f"editor-workspace:{workspace}:{row['edit_version']}"
    rate_limit(request, workspace_failure, 100, 900, charge=False)
    matched = verify_password(row['edit_password_hash'], body.password)
    if not matched:
        rate_limit(request, workspace_failure, 100, 900)
        rate_limit(request, failure_key, 10, 900)
        raise HTTPException(401, '편집 비밀번호가 맞지 않아요.')
    token = secrets.token_urlsafe(32)
    with database.connection() as db:
        fresh = locked_workspace(db, workspace)
        if (
            not shared_link(fresh, share)
            or fresh['edit_password_hash'] != row['edit_password_hash']
            or version != f"{fresh['edit_version']}"
        ):
            raise HTTPException(401, '공유 설정이 변경됐어요. 페이지를 새로고침하고 다시 입력해 주세요.')
        previous = request.cookies.get(editor_cookie_name(request, workspace), '')
        if previous and len(previous) <= 200:
            db.execute(
                'DELETE FROM moa_editor_sessions WHERE token_hash=%s AND workspace_id=%s',
                (token_hash(previous), workspace),
            )
        db.execute(
            '''INSERT INTO moa_editor_sessions(token_hash,workspace_id,edit_version,expires_at)
            VALUES (%s,%s,%s,now()+%s*interval '1 second')''',
            (token_hash(token), workspace, fresh['edit_version'], SESSION_SECONDS),
        )
        db.execute(
            'DELETE FROM moa_rate_limits WHERE key=%s', (digest(request.app.state.settings.auth_secret, failure_key),)
        )
    response = JSONResponse({'ok': True})
    response.set_cookie(
        editor_cookie_name(request, workspace),
        token,
        max_age=SESSION_SECONDS,
        secure=request.app.state.settings.secure,
        httponly=True,
        samesite='lax',
        path='/',
    )
    return response


@router.delete('/{workspace}/editor-session')
def lock_editor(workspace: str, request: Request):
    token = request.cookies.get(editor_cookie_name(request, workspace), '')
    if token and len(token) <= 200:
        with request.app.state.db.connection() as db:
            db.execute(
                'DELETE FROM moa_editor_sessions WHERE token_hash=%s AND workspace_id=%s',
                (token_hash(token), workspace),
            )
    response = JSONResponse({'ok': True})
    response.delete_cookie(
        editor_cookie_name(request, workspace),
        path='/',
        secure=request.app.state.settings.secure,
        httponly=True,
        samesite='lax',
    )
    return response

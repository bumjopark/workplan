"""Public viewing, owner management and browser-scoped shared editing."""

import hmac

from fastapi import HTTPException

from .auth import token_hash

WORKSPACE_NOT_FOUND = "워크스페이스를 찾을 수 없어요."


def editor_cookie_name(request, workspace):
    prefix = '__Host-' if request.app.state.settings.secure else ''
    return prefix + 'moa_edit_' + token_hash(workspace)[:24]


def shared_link(row, share):
    return bool(row['share_token'] and share and share.isascii() and hmac.compare_digest(row['share_token'], share))


def workspace_row(db, workspace, lock=False, metadata=False):
    if workspace == 'demo':
        raise HTTPException(410, '체험 공간이 브라우저 전용으로 바뀌었어요. 페이지를 새로고침해 주세요.')
    if len(workspace) > 80:
        raise HTTPException(404, WORKSPACE_NOT_FOUND)
    columns = (
        'id,owner_id,kind,share_token,revision,updated_at,edit_version,edit_password_hash IS NOT NULL AS edit_password_set'
        if metadata
        else '*'
    )
    row = db.execute(
        f'SELECT {columns} FROM moa_workspaces WHERE id=%s' + (' FOR UPDATE' if lock else ''), (workspace,)
    ).fetchone()
    if not row:
        raise HTTPException(404, WORKSPACE_NOT_FOUND)
    return row


def locked_workspace(db, workspace):
    return workspace_row(db, workspace, lock=True)


def permission(row, user, share=None, *, request=None, db=None):
    is_owner = bool(user and row['owner_id'] == user['id'])
    shared = shared_link(row, share)
    if row['kind'] != 'personal' or not (is_owner or shared):
        raise HTTPException(404, WORKSPACE_NOT_FOUND)
    configured = bool(row.get('edit_password_hash') or row.get('edit_password_set'))
    can_unlock = bool(shared and configured and not is_owner)
    editor = False
    if can_unlock and request and db:
        token = request.cookies.get(editor_cookie_name(request, row['id']), '')
        if token and len(token) <= 200:
            editor = bool(
                db.execute(
                    '''SELECT 1 FROM moa_editor_sessions WHERE token_hash=%s AND workspace_id=%s
                AND edit_version=%s AND expires_at>now()''',
                    (token_hash(token), row['id'], row['edit_version']),
                ).fetchone()
            )
    version = f"{row['edit_version']}"
    # A non-credential storage namespace, issued only after fresh authorization.
    # It changes on reauthentication or revocation and cannot authenticate an API call.
    draft_scope = (
        token_hash(f"draft:{row['id']}:{version}:{user['id'] if is_owner else token}")
        if shared and (is_owner or editor)
        else None
    )
    return {
        'canEdit': bool(is_owner or editor),
        'canShare': bool(is_owner),
        'isOwner': is_owner,
        'kind': row['kind'],
        'canUnlock': can_unlock,
        'editorSession': editor,
        'editAccessVersion': version,
        'draftScope': draft_scope,
    }


def require_edit(access):
    # Public writes cannot tell a missing workspace from one they may not edit.
    if not access['canEdit']:
        raise HTTPException(404, WORKSPACE_NOT_FOUND)
    return access


def invalidate_editors(db, workspace):
    db.execute('UPDATE moa_workspaces SET edit_version=edit_version+1 WHERE id=%s', (workspace,))
    db.execute('DELETE FROM moa_editor_sessions WHERE workspace_id=%s', (workspace,))

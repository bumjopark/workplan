"""Owned workspaces, schedule state and share links."""

import hashlib
import json
import secrets
import uuid

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field
from psycopg.types.json import Jsonb

from .auth import client_ip, current_user, rate_limit, require_user
from .korean_holidays import korean_holidays
from .scheduler import ValidationError, schedule, validate
from .storage import SCHEDULE_HISTORY_SHOWN, trim_schedule_history
from .workspace_access import invalidate_editors, locked_workspace, permission, require_edit, workspace_row

router = APIRouter(prefix="/api")


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class WorkspaceCreate(Body):
    name: str = Field(min_length=1, max_length=80)
    startDate: str
    requestId: uuid.UUID | None = None


class StateSave(Body):
    revision: int = Field(strict=True, ge=1)
    data: dict
    description: str = Field(default="일정 변경", max_length=200)


class Undo(Body):
    revision: int = Field(strict=True, ge=1)


def state_payload(db, row, access, calculated=None):
    warning = None
    if calculated is None:
        try:
            calculated = schedule(row["data"])
        except ValidationError as error:
            # Old snapshots must remain accessible even if today's calculation
            # budget rejects them. Do not run an unbounded legacy scheduler.
            calculated, warning = {}, str(error)
    history = (
        db.execute(
            "SELECT revision,description,created_at FROM moa_history WHERE workspace_id=%s ORDER BY revision DESC LIMIT %s",
            (row["id"], SCHEDULE_HISTORY_SHOWN),
        ).fetchall()
        if access["isOwner"] or access["canEdit"]
        else []
    )
    return {
        "workspaceId": row["id"],
        "revision": row["revision"],
        "data": row["data"],
        "schedule": calculated,
        "updatedAt": row["updated_at"].isoformat(),
        "access": access,
        **({"scheduleWarning": warning} if warning else {}),
        "history": [
            {"revision": h["revision"], "description": h["description"], "createdAt": h["created_at"].isoformat()}
            for h in history
        ],
    }


@router.get("/workspaces")
def list_workspaces(request: Request):
    user = require_user(request)
    with request.app.state.db.connection() as db:
        rows = db.execute(
            "SELECT id,data->>'name' AS name,created_at,creation_key FROM moa_workspaces WHERE owner_id=%s AND kind='personal' ORDER BY created_at DESC,id",
            (user["id"],),
        ).fetchall()
    return [
        {
            "id": row["id"],
            "name": row["name"],
            "requestId": str(row["creation_key"]) if row["creation_key"] else None,
            "createdAt": row["created_at"].isoformat(),
        }
        for row in rows
    ]


@router.post("/workspaces", status_code=201)
def create_workspace(body: WorkspaceCreate, request: Request):
    user = require_user(request)
    data = validate(
        {
            "name": body.name.strip(),
            "startDate": body.startDate,
            "people": [],
            "categories": [{"id": "general", "name": "일반"}],
            "tasks": [],
            "leaves": [],
            "holidays": korean_holidays(),
            "isExample": False,
        }
    )
    rate_limit(request, 'workspace-create:' + user['id'], 20, 3600)
    fingerprint = hashlib.sha256(json.dumps([data['name'], data['startDate']], ensure_ascii=False).encode()).hexdigest()
    with request.app.state.db.connection() as db:
        # Serialize retries so a lost response cannot create a duplicate space.
        if body.requestId:
            db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (str(body.requestId),))
            previous = db.execute(
                "SELECT * FROM moa_workspaces WHERE owner_id=%s AND creation_key=%s", (user['id'], body.requestId)
            ).fetchone()
            if previous:
                if previous['creation_fingerprint'] != fingerprint:
                    raise HTTPException(409, "이미 처리한 생성 요청이에요. 목록을 새로고침해 주세요.")
                return state_payload(db, previous, permission(previous, user))
        row = db.execute(
            """INSERT INTO moa_workspaces(id,owner_id,kind,data,creation_key,creation_fingerprint)
               VALUES (%s,%s,'personal',%s,%s,%s) RETURNING *""",
            (str(uuid.uuid4()), user['id'], Jsonb(data), body.requestId, fingerprint),
        ).fetchone()
        return state_payload(db, row, permission(row, user))


@router.get("/shared/{token}")
def shared_workspace(token: str, request: Request):
    if len(token) > 100:
        raise HTTPException(404, "공유 링크를 찾을 수 없어요.")
    with request.app.state.db.connection() as db:
        row = db.execute(
            "SELECT id,data->>'name' AS name FROM moa_workspaces WHERE share_token=%s AND kind='personal'", (token,)
        ).fetchone()
    if not row:
        raise HTTPException(404, "공유가 종료되었거나 올바르지 않은 링크예요.")
    # Bootstrap a shared page in one request instead of simultaneous session/link calls.
    return {
        **row,
        "session": {"user": current_user(request)},
    }


@router.get("/state")
def get_state(request: Request, workspace: str, share: str | None = None):
    user = current_user(request)
    with request.app.state.db.connection() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        row = workspace_row(db, workspace, metadata=True)
        access = permission(row, user, share, request=request, db=db)
        # Compression can change wire bytes without changing workspace content.
        etag = f'W/"{row["id"]}:{row["revision"]}:{int(access["canEdit"])}:{int(access["isOwner"])}:{int(access["canUnlock"])}:{access["editAccessVersion"]}:{access["draftScope"] or ""}"'
        tags = request.headers.get("if-none-match", "").split(",")
        if any(tag.strip() == "*" or tag.strip().removeprefix("W/") == etag.removeprefix("W/") for tag in tags):
            return Response(status_code=304, headers={"ETag": etag})

        def build():
            # The transaction snapshot matches the metadata and ETag above.
            full = workspace_row(db, workspace)
            return JSONResponse(state_payload(db, full, access)).body

        # Cache only after fresh permission checks, and separate owner/viewer bodies.
        body = request.app.state.state_cache.get_or_build(
            (row["id"], row["revision"], row["updated_at"], tuple(access.items())), build
        )
    return Response(body, media_type="application/json", headers={"ETag": etag})


def mutate(request, workspace, body, undo=False, share=None):
    user = current_user(request)
    rate_limit(request, "write:" + client_ip(request), 180, 60)
    # Reject untrusted/expired editors before validation or schedule work.
    # This preflight holds no row lock; permissions are checked again below.
    with request.app.state.db.connection() as db:
        initial = workspace_row(db, workspace, metadata=True)
        require_edit(permission(initial, user, share, request=request, db=db))
    data = None if undo else validate(body.data)
    calculated = schedule(data) if data is not None else None
    conflict = False
    with request.app.state.db.connection() as db:
        row = locked_workspace(db, workspace)
        access = require_edit(permission(row, user, share, request=request, db=db))
        if row["revision"] != body.revision:
            conflict = True
        else:
            if undo:
                previous = db.execute(
                    "SELECT * FROM moa_history WHERE workspace_id=%s ORDER BY revision DESC LIMIT 1", (row["id"],)
                ).fetchone()
                if not previous:
                    raise HTTPException(400, "되돌릴 변경 사항이 없어요.")
                data = previous["data"]
                db.execute(
                    "DELETE FROM moa_history WHERE workspace_id=%s AND revision=%s", (row["id"], previous["revision"])
                )
            else:
                db.execute(
                    "INSERT INTO moa_history(workspace_id,revision,data,description,actor_id) VALUES (%s,%s,%s,%s,%s)",
                    (
                        row["id"],
                        row["revision"],
                        Jsonb(row["data"]),
                        body.description,
                        user["id"] if access["isOwner"] else None,
                    ),
                )
                trim_schedule_history(db, row['id'])
            row = db.execute(
                "UPDATE moa_workspaces SET revision=revision+1,data=%s,updated_at=now() WHERE id=%s RETURNING *",
                (Jsonb(data), row["id"]),
            ).fetchone()
        result = state_payload(db, row, access, None if conflict else calculated)
    # Connections and locks are released before any response is sent.
    return JSONResponse(
        {"error": "다른 변경이 먼저 저장되었어요.", "state": result} if conflict else result,
        status_code=409 if conflict else 200,
    )


@router.put("/state")
def save_state(body: StateSave, request: Request, workspace: str, share: str | None = None):
    return mutate(request, workspace, body, share=share)


@router.post("/undo")
def undo_state(body: Undo, request: Request, workspace: str, share: str | None = None):
    return mutate(request, workspace, body, True, share)


@router.get("/workspaces/{workspace}/share")
def get_share(workspace: str, request: Request):
    user = require_user(request)
    with request.app.state.db.connection() as db:
        row = workspace_row(db, workspace)
        access = permission(row, user)
        if not access["isOwner"]:
            raise HTTPException(403, "소유자만 공유 설정을 볼 수 있어요.")
    return {
        "url": request.app.state.settings.site_url + "/s/" + row["share_token"] if row["share_token"] else None,
        "canShare": access["canShare"],
        "editorPasswordSet": bool(row["edit_password_hash"]),
    }


@router.post("/workspaces/{workspace}/share")
def rotate_share(workspace: str, request: Request):
    user = require_user(request)
    with request.app.state.db.connection() as db:
        row = workspace_row(db, workspace, lock=True)
        if not permission(row, user)["canShare"]:
            raise HTTPException(403, "소유자만 공유할 수 있어요.")
        token = secrets.token_urlsafe(32)
        db.execute("UPDATE moa_workspaces SET share_token=%s WHERE id=%s", (token, row["id"]))
        invalidate_editors(db, workspace)
    return {"url": request.app.state.settings.site_url + "/s/" + token}


@router.delete("/workspaces/{workspace}/share")
def revoke_share(workspace: str, request: Request):
    user = require_user(request)
    with request.app.state.db.connection() as db:
        row = locked_workspace(db, workspace)
        if not permission(row, user)["isOwner"]:
            raise HTTPException(403, "소유자만 공유를 종료할 수 있어요.")
        db.execute("UPDATE moa_workspaces SET share_token=NULL WHERE id=%s", (row["id"],))
        invalidate_editors(db, workspace)
    return {"ok": True}


class Removal(Body):
    name: str = Field(min_length=1, max_length=80)


@router.delete("/workspaces/{workspace}")
def remove_workspace(workspace: str, body: Removal, request: Request):
    user = require_user(request)
    with request.app.state.db.connection() as db:
        row = locked_workspace(db, workspace)
        permission(row, user)
        if row['data']['name'] != body.name:
            raise HTTPException(409, "삭제할 공간의 현재 이름을 확인해 주세요.")
        db.execute("DELETE FROM moa_workspaces WHERE id=%s", (workspace,))
    return {"ok": True}

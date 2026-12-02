"""The installer controls the instance. Shared editors use separate, per-space sessions."""

import hmac
import secrets

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict
from .auth import client_ip, current_user, owner_session_hash, rate_limit
from .passwords import Password

router = APIRouter(prefix="/api")


class Login(BaseModel):
    model_config = ConfigDict(extra="forbid")
    password: Password


@router.get("/session")
def session(request: Request):
    return {"user": current_user(request)}


@router.post("/auth/login")
def login(request: Request, body: Login):
    settings = request.app.state.settings
    valid = hmac.compare_digest(settings.owner_password.encode(), body.password.encode())
    rate_limit(request, 'owner-login:' + client_ip(request), 30, 900, charge=not valid)
    if not valid:
        raise HTTPException(401, "소유자 비밀번호를 확인해 주세요.")
    token = secrets.token_urlsafe(32)
    with request.app.state.db.connection() as db:
        db.execute(
            "INSERT INTO moa_sessions(token_hash,expires_at) VALUES (%s,now()+interval '12 hours')",
            (owner_session_hash(settings, token),),
        )
    response = JSONResponse({"ok": True})
    response.set_cookie(
        settings.cookie_name, token, max_age=43200, httponly=True, secure=settings.secure, samesite="lax", path="/"
    )
    return response


@router.post("/auth/logout")
def logout(request: Request):
    settings = request.app.state.settings
    token = request.cookies.get(settings.cookie_name, "")
    with request.app.state.db.connection() as db:
        db.execute("DELETE FROM moa_sessions WHERE token_hash=%s", (owner_session_hash(settings, token),))
    response = JSONResponse({"ok": True})
    response.delete_cookie(settings.cookie_name, path="/", secure=settings.secure, httponly=True, samesite="lax")
    return response

"""Application assembly: request guard, routers, error handlers and the local frontend."""

import asyncio
import logging
import re
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from urllib.parse import urlparse

import psycopg
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response
from psycopg_pool import PoolTimeout

from .owner import router as owner_router
from .config import Settings
from .database import Database
from .documents import router as documents_router
from .scheduler import ValidationError
from .state_cache import StateCache
from .security import APP_ROUTE, ROBOTS_TXT, SECURITY_HEADERS
from .workspace_editors import router as editor_router
from .workspaces import router as workspaces_router

ROOT = Path(__file__).resolve().parent.parent
logger = logging.getLogger("moa")
BUSY = "접속이 잠시 몰리고 있어요. 잠시 후 다시 시도해 주세요."

LARGE_BODY_ROUTES = (
    ("PUT", re.compile(r"/api/state")),
    ("POST", re.compile(r"/api/workspaces/[^/]+/documents")),
    ("PUT", re.compile(r"/api/workspaces/[^/]+/documents/[^/]+")),
)


def body_limit(method, path):
    for verb, pattern in LARGE_BODY_ROUTES:
        if method == verb and pattern.fullmatch(path):
            return 2_000_000
    return 16 * 1024


class Guard:
    def __init__(self, app, settings, queue_limit=1024, queue_timeout=5.0):
        self.app, self.settings = app, settings
        # Bound expensive API work, not idle connections or browser asset delivery.
        self.api_slots = asyncio.Semaphore(64)
        self.waiting = 0
        self.queue_limit, self.queue_timeout = queue_limit, queue_timeout

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = dict(scope["headers"])
        method = scope["method"]

        async def protected_send(message):
            if message["type"] == "http.response.start":
                message["headers"] = list(message.get("headers", [])) + [
                    (name.lower().encode(), value.encode()) for name, value in SECURITY_HEADERS.items()
                ]
                if self.settings.secure:
                    message["headers"].append((b"strict-transport-security", b"max-age=31536000"))
                if scope["path"].startswith("/api/"):
                    message["headers"].append((b"cache-control", b"no-store"))
                if scope["path"] != "/" and not scope["path"].startswith("/assets/"):
                    message["headers"].append((b"x-robots-tag", b"noindex, nofollow"))
            await send(message)

        async def reject(status, error):
            await JSONResponse({"error": error}, status_code=status)(scope, receive, protected_send)

        if headers.get(b"host", b"").decode() != urlparse(self.settings.site_url).netloc:
            return await reject(400, "등록된 주소로 접속해 주세요.")
        if self.settings.secure and scope.get("scheme") != "https":
            if method in {"GET", "HEAD"}:
                return await Response(
                    status_code=308,
                    headers={
                        "Location": self.settings.site_url
                        + scope.get("raw_path", b"/").decode()
                        + ("?" + scope["query_string"].decode() if scope.get("query_string") else "")
                    },
                )(scope, receive, protected_send)
            return await reject(426, "HTTPS 주소로 다시 접속해 주세요.")

        async def process():
            nonlocal receive
            if method in {"POST", "PUT", "PATCH", "DELETE"}:
                if headers.get(b"origin", b"").decode() != self.settings.site_url:
                    return await reject(403, "이 사이트에서 다시 시도해 주세요.")
                if headers.get(b"content-type", b"").split(b";")[0].lower() != b"application/json":
                    return await reject(415, "JSON 형식으로 요청해 주세요.")

                limit = body_limit(method, scope["path"])

                async def read_body():
                    length = headers.get(b"content-length", b"").strip().lstrip(b"0")
                    if length.isdigit() and (len(length) > len(str(limit)) or int(length) > limit):
                        raise OverflowError()
                    chunks, size = [], 0
                    while True:
                        message = await receive()
                        if message["type"] == "http.disconnect":
                            raise ConnectionError()
                        chunk = message.get("body", b"")
                        size += len(chunk)
                        if size > limit:
                            raise OverflowError()
                        chunks.append(chunk)
                        if not message.get("more_body"):
                            return b"".join(chunks)

                try:
                    body = await asyncio.wait_for(read_body(), 15)
                except OverflowError:
                    return await reject(413, "요청 데이터가 너무 커요.")
                except (TimeoutError, ConnectionError):
                    return await reject(408, "요청 시간이 초과되었어요.")
                original_receive = receive
                delivered = False

                async def replay():
                    nonlocal delivered
                    if not delivered:
                        delivered = True
                        return {"type": "http.request", "body": body, "more_body": False}
                    return await original_receive()

                receive = replay
            await self.app(scope, receive, protected_send)

        # Unknown/static URLs must not bypass the upload memory bound either.
        if scope["path"].startswith("/api/") or method in {"POST", "PUT", "PATCH", "DELETE"}:
            if self.api_slots.locked():
                if self.waiting >= self.queue_limit:
                    return await reject(503, BUSY)
                self.waiting += 1
                try:
                    await asyncio.wait_for(self.api_slots.acquire(), self.queue_timeout)
                except TimeoutError:
                    return await reject(503, BUSY)
                finally:
                    self.waiting -= 1
            else:
                await self.api_slots.acquire()
            try:
                await process()
            finally:
                self.api_slots.release()
        else:
            await process()


def create_app(settings=None, *, serve_frontend=True):
    settings = (settings or Settings.from_env()).validate()
    database = Database(settings.database_url)

    @asynccontextmanager
    async def lifespan(app):
        await asyncio.to_thread(database.open)

        async def cleanup():
            while True:
                await asyncio.sleep(300)
                try:
                    await asyncio.to_thread(database.cleanup)
                except Exception:
                    logger.exception("Expired authentication data cleanup failed")

        task = asyncio.create_task(cleanup())
        try:
            yield
        finally:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
            await asyncio.to_thread(database.close)

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings, app.state.db = settings, database
    app.state.state_cache = StateCache()
    app.add_middleware(Guard, settings=settings)
    app.include_router(owner_router)
    app.include_router(editor_router)
    app.include_router(documents_router)
    app.include_router(workspaces_router)

    @app.exception_handler(HTTPException)
    async def http_error(request, error):
        return JSONResponse({"error": error.detail}, status_code=error.status_code, headers=error.headers)

    @app.exception_handler(RequestValidationError)
    async def input_error(request, error):
        return JSONResponse({"error": "입력한 내용과 형식을 확인해 주세요."}, status_code=422)

    @app.exception_handler(ValidationError)
    async def schedule_error(request, error):
        return JSONResponse({"error": str(error)}, status_code=400)

    async def database_error(request, error):
        logger.error("Database request failed: %s", type(error).__name__)
        return JSONResponse({"error": "잠시 연결이 원활하지 않아요. 다시 시도해 주세요."}, status_code=503)

    app.add_exception_handler(psycopg.Error, database_error)
    app.add_exception_handler(PoolTimeout, database_error)

    @app.exception_handler(Exception)
    async def unexpected_error(request, error):
        logger.error("Unexpected request failure", exc_info=(type(error), error, error.__traceback__))
        return JSONResponse(
            {"error": "요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요."},
            status_code=500,
            headers={**SECURITY_HEADERS, "Cache-Control": "no-store"},
        )

    @app.api_route("/api/health", methods=['GET', 'HEAD'])
    def health():
        with database.connection() as db:
            db.execute("SELECT 1")
        return {"ok": True, "storage": "postgresql"}

    def static(path: str, request: Request):
        if re.fullmatch(APP_ROUTE + '/', path):
            return RedirectResponse(
                '/' + path[:-1] + ('?' + request.url.query if request.url.query else ''), status_code=308
            )
        if path == 'robots.txt':
            return Response(ROBOTS_TXT, media_type='text/plain')
        if path.startswith("api/"):
            raise HTTPException(404, "요청한 API를 찾을 수 없어요.")
        dist = (ROOT / "dist").resolve()
        target = (dist / path).resolve()
        if not target.is_relative_to(dist):
            raise HTTPException(404, "페이지를 찾을 수 없어요.")
        if not target.is_file():
            if path and not re.fullmatch(APP_ROUTE, path):
                if (dist / '404.html').is_file():
                    return FileResponse(dist / '404.html', status_code=404, headers={'Cache-Control': 'no-store'})
                raise HTTPException(404, "페이지를 찾을 수 없어요.")
            target = dist / "index.html"
        if not target.is_file():
            raise HTTPException(503, "화면을 준비하고 있어요.")
        # Vite assets and versioned media change URL when their contents change.
        if path.startswith('assets/') or re.fullmatch(r'media/[^/]+-[0-9a-f]{12}\.mp4', path):
            cache = 'public, max-age=31536000, immutable'
        elif target.name == 'index.html':
            cache = 'no-store'
        else:
            cache = 'no-cache'
        return FileResponse(target, headers={'Cache-Control': cache})

    if serve_frontend:
        app.add_api_route("/{path:path}", static, methods=["GET", "HEAD"])
    return app

"""Independent project documents. Schedule access never grants document access."""

import copy
import json
import secrets
from datetime import datetime
from math import floor, isfinite
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator
from psycopg.types.json import Jsonb

from .auth import session_user
from .scheduler import LIMITS, check_unicode, parse_date, valid_id
from .workspace_access import locked_workspace, workspace_row
from .storage import check_document_bytes

CONTRACT = json.loads((Path(__file__).parent.parent / 'shared/project_contract.json').read_text())
router = APIRouter()
LEGACY_READ_ONLY = '이전 문서는 읽기 전용이에요. 제출 시점의 자료는 기준선에 보관해 주세요.'
Identifier = Annotated[str, Field(pattern=r'^[a-zA-Z0-9_-]{1,80}$')]
ShortText = Annotated[str, Field(max_length=160)]
Month = Annotated[str, Field(pattern=r'^(20\d\d|2100)-(0[1-9]|1[0-2])$')]
MilliMM = Annotated[int, Field(strict=True, ge=0, le=CONTRACT['maxMilliMM'])]


class Strict(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)


class SourceRow(Strict):
    title: ShortText
    role: ShortText
    start: str
    end: str
    values: dict[Month, MilliMM] = Field(default_factory=dict, max_length=CONTRACT['months'])


class DocumentRow(Strict):
    id: Identifier
    parentId: Identifier | None = None
    title: ShortText
    role: ShortText = ''
    start: str = ''
    end: str = ''
    notes: str = Field(default='', max_length=LIMITS['notes'])
    owner: ShortText = ''
    deliverable: str = Field(default='', max_length=CONTRACT['dictionaryText'])
    acceptance: str = Field(default='', max_length=CONTRACT['dictionaryText'])
    personId: Identifier | None = None
    days: int | None = Field(default=None, ge=1, le=LIMITS['duration'])
    taskIds: list[Identifier] = Field(default_factory=list, max_length=LIMITS['tasks'])
    targetId: Identifier
    values: dict[Month, MilliMM] = Field(default_factory=dict, max_length=CONTRACT['months'])
    source: SourceRow | None = None


class DocumentData(Strict):
    kind: Literal['wbs', 'effort']
    title: str = Field(min_length=1, max_length=160)
    note: str = Field(default='', max_length=LIMITS['notes'])
    months: list[Month] = Field(max_length=CONTRACT['months'])
    hoursPerMonth: int = Field(ge=1, le=1000)
    rows: list[DocumentRow] = Field(max_length=CONTRACT['rows'])
    sourceRevision: int | None = Field(default=None, ge=1)
    sourceDate: str = ''

    @model_validator(mode='after')
    def valid_document(self):
        check_unicode(self.model_dump())
        if not self.title.strip():
            raise ValueError('문서 이름을 입력해 주세요.')
        if len(set(self.months)) != len(self.months) or self.months != sorted(self.months):
            raise ValueError('월이 중복되거나 순서가 올바르지 않습니다.')
        if self.kind == 'effort' and not self.months:
            raise ValueError('공수계획에는 월이 필요합니다.')
        rows = {row.id: row for row in self.rows}
        if len(rows) != len(self.rows) or len({r.targetId for r in self.rows}) != len(self.rows):
            raise ValueError('항목 ID가 중복됩니다.')
        if self.sourceDate:
            parse_date(self.sourceDate)
        for row in self.rows:
            if not valid_id(row.id) or not valid_id(row.targetId) or not row.title.strip():
                raise ValueError('항목 이름과 ID를 확인해 주세요.')
            if len(set(row.taskIds)) != len(row.taskIds) or not set(row.values) <= set(self.months):
                raise ValueError('연결 업무와 월을 확인해 주세요.')
            for item in [row, *([row.source] if row.source else [])]:
                for date in [item.start, item.end]:
                    if date:
                        parse_date(date)
                if item.start and item.end and item.start > item.end:
                    raise ValueError('종료일은 시작일 이후여야 합니다.')
            if self.kind == 'effort' and row.parentId is not None:
                raise ValueError('공수 행은 평면 구조입니다.')
            seen = {row.id}
            parent = row.parentId
            while parent is not None:
                if parent not in rows or parent in seen:
                    raise ValueError('상위 항목이 없거나 순환 관계입니다.')
                seen.add(parent)
                parent = rows[parent].parentId
        return self


class BaselineMonth(Strict):
    minutes: int | float = Field(ge=0, le=LIMITS['schedulePersonDays'] * CONTRACT['maxDailyMinutes'])
    unknown: bool

    @model_validator(mode='after')
    def valid_minutes(self):
        if not isfinite(self.minutes) or abs(self.minutes * 100 - round(self.minutes * 100)) > 0.00001:
            raise ValueError('확인된 분은 소수 둘째 자리까지 입력해 주세요.')
        return self


class BaselineTask(Strict):
    number: str = Field(pattern=r'^\d+(?:\.\d+){1,3}$')
    parentNumber: str = ''
    title: ShortText
    category: ShortText
    milestone: bool
    summary: bool
    status: Literal['todo', 'doing', 'done']
    progress: int = Field(ge=0, le=100)
    start: str
    end: str
    days: int = Field(ge=0, le=101 * 366)
    role: str = Field(max_length=LIMITS['people'] * 82)
    owner: ShortText
    deliverable: str = Field(max_length=CONTRACT['dictionaryText'])
    acceptance: str = Field(max_length=CONTRACT['dictionaryText'])
    monthly: dict[Month, BaselineMonth] = Field(max_length=101 * 12)


class BaselineRow(Strict):
    id: Identifier
    parentId: None = None
    title: ShortText
    role: ShortText
    start: str
    end: str
    values: dict[
        Month, Annotated[int, Field(ge=0, le=LIMITS['schedulePersonDays'] * CONTRACT['maxDailyMinutes'] * 1000 // 60)]
    ] = Field(max_length=101 * 12)
    rowKind: Literal['links', 'person']
    taskIds: list[Identifier] = Field(max_length=LIMITS['tasks'])
    personId: Identifier | None
    monthly: dict[Month, BaselineMonth] = Field(max_length=101 * 12)


class BaselineData(Strict):
    kind: Literal['baseline']
    title: str = Field(min_length=1, max_length=160)
    note: Literal['']
    months: list[Month] = Field(min_length=1, max_length=101 * 12)
    hoursPerMonth: int = Field(ge=1, le=1000)
    rows: list[BaselineRow] = Field(min_length=1, max_length=LIMITS['people'] + 1)
    tasks: list[BaselineTask] = Field(max_length=LIMITS['tasks'])
    sourceRevision: int = Field(ge=1)
    sourceDate: str
    capturedAt: str

    @model_validator(mode='after')
    def valid_baseline(self):
        check_unicode(self.model_dump())
        if not self.title.strip() or self.months != sorted(set(self.months)):
            raise ValueError('기준선 이름과 월 순서를 확인해 주세요.')
        parse_date(self.sourceDate)
        try:
            stamp = datetime.fromisoformat(self.capturedAt)
        except ValueError:
            raise ValueError('기준선 저장 시각을 확인해 주세요.') from None
        if stamp.tzinfo is None or self.capturedAt[:10] != self.sourceDate:
            raise ValueError('기준선 저장 시각을 확인해 주세요.')
        links = [row for row in self.rows if row.rowKind == 'links']
        people = [row for row in self.rows if row.rowKind == 'person']
        if len(links) != 1 or len(links[0].taskIds) != len(self.tasks) or len(set(links[0].taskIds)) != len(self.tasks):
            raise ValueError('기준선 업무 연결을 확인해 주세요.')
        if links[0].personId is not None or links[0].monthly or links[0].values != {month: 0 for month in self.months}:
            raise ValueError('기준선 업무 연결을 확인해 주세요.')
        if (
            len({row.id for row in self.rows}) != len(self.rows)
            or any(row.personId is None or row.taskIds for row in people)
            or len({row.personId for row in people}) != len(people)
        ):
            raise ValueError('기준선 담당자 연결을 확인해 주세요.')
        tasks = {task.number: task for task in self.tasks}
        if len(tasks) != len(self.tasks):
            raise ValueError('기준선 WBS 번호가 중복됩니다.')
        for task in self.tasks:
            if (
                not task.title.strip()
                or task.parentNumber
                and (task.parentNumber not in tasks or not task.number.startswith(task.parentNumber + '.'))
            ):
                raise ValueError('기준선 상위 업무를 확인해 주세요.')
            if task.milestone and (task.summary or task.days or task.start != task.end or task.monthly):
                raise ValueError('기준선 마일스톤을 확인해 주세요.')
        for row in [*self.tasks, *self.rows]:
            for date in [row.start, row.end]:
                if date:
                    parse_date(date)
            if row.start and row.end and row.start > row.end or not set(row.monthly) <= set(self.months):
                raise ValueError('기준선 날짜와 월을 확인해 주세요.')
        for row in people:
            expected = {
                month: floor(row.monthly[month].minutes / (self.hoursPerMonth * 60) * 1000 + 0.5)
                if month in row.monthly
                else 0
                for month in self.months
                if month not in row.monthly or not row.monthly[month].unknown
            }
            if row.values != expected:
                raise ValueError('기준선 호환 공수 값을 확인해 주세요.')
        return self


class Create(Strict):
    id: Identifier
    data: DocumentData | BaselineData


class Save(Strict):
    revision: int = Field(ge=1)
    data: DocumentData | BaselineData


class Revision(Strict):
    revision: int = Field(ge=1)


class Finalize(Revision):
    id: Identifier


def owner_access(db, request, workspace, write=False):
    user = session_user(db, request)
    if not user:
        raise HTTPException(404, '문서를 찾을 수 없어요.')
    # Keep lock order identical to schedule writes.
    try:
        row = locked_workspace(db, workspace) if write else workspace_row(db, workspace, metadata=True)
    except HTTPException as error:
        if error.status_code in (404, 410):
            raise HTTPException(404, '문서를 찾을 수 없어요.') from None
        raise
    if row['kind'] != 'personal' or row['owner_id'] != user['id']:
        raise HTTPException(404, '문서를 찾을 수 없어요.')
    return row


def document_row(db, workspace, identifier, lock=False):
    row = db.execute(
        'SELECT * FROM moa_documents WHERE id=%s AND workspace_id=%s' + (' FOR UPDATE' if lock else ''),
        (identifier, workspace),
    ).fetchone()
    if not row:
        raise HTTPException(404, '문서를 찾을 수 없어요.')
    return row


def payload(row, public=False):
    data = copy.deepcopy(row['data'])
    if public:
        data['sourceRevision'] = None
        data['sourceDate'] = ''
        for item in data['rows']:
            item.update(source=None, taskIds=[], personId=None, targetId=item['id'])
    return {
        'id': row['id'],
        'revision': row['revision'],
        'status': row['status'],
        'data': data,
        'updatedAt': row['updated_at'].isoformat(),
        'shareUrl': f"/d/{row['share_token']}" if row['share_token'] and not public else None,
    }


def check_revision(row, revision, draft=False):
    if draft and row['data']['kind'] == 'baseline':
        raise HTTPException(409, '기준선은 저장한 내용을 변경하거나 다시 확정할 수 없어요.')
    if row['revision'] != revision:
        raise HTTPException(409, '다른 창에서 문서가 변경됐어요. 입력 내용을 보관한 뒤 최신 문서를 다시 열어 주세요.')
    if draft and row['status'] != 'draft':
        raise HTTPException(409, LEGACY_READ_ONLY)


def check_count(db, workspace):
    count = db.execute('SELECT count(*) AS n FROM moa_documents WHERE workspace_id=%s', (workspace,)).fetchone()['n']
    if count >= CONTRACT['documents']:
        raise HTTPException(400, f"문서는 공간당 {CONTRACT['documents']}개까지 보관할 수 있어요.")


@router.get('/api/workspaces/{workspace}/documents')
def list_documents(workspace: str, request: Request):
    with request.app.state.db.connection() as db:
        owner_access(db, request, workspace)
        return db.execute(
            "SELECT id,revision,status,data->>'title' AS title,data->>'kind' AS kind,updated_at AS \"updatedAt\" FROM moa_documents WHERE workspace_id=%s ORDER BY updated_at DESC,id",
            (workspace,),
        ).fetchall()


@router.post('/api/workspaces/{workspace}/documents', status_code=201)
def create_document(workspace: str, body: Create, request: Request):
    data = body.data.model_dump()
    status = 'final' if data['kind'] == 'baseline' else 'draft'
    with request.app.state.db.connection() as db:
        owner_access(db, request, workspace, True)
        existing = db.execute('SELECT * FROM moa_documents WHERE id=%s', (body.id,)).fetchone()
        if (
            existing
            and existing['workspace_id'] == workspace
            and existing['data'] == data
            and existing['status'] == status
        ):
            return payload(existing)
        if data['kind'] != 'baseline':
            raise HTTPException(400, LEGACY_READ_ONLY)
        if existing:
            raise HTTPException(409, '문서 ID가 이미 사용 중이에요.')
        check_count(db, workspace)
        check_document_bytes(db, workspace, data)
        row = db.execute(
            'INSERT INTO moa_documents(id,workspace_id,status,data) VALUES (%s,%s,%s,%s) RETURNING *',
            (body.id, workspace, status, Jsonb(data)),
        ).fetchone()
        return payload(row)


@router.get('/api/workspaces/{workspace}/documents/{identifier}')
def get_document(workspace: str, identifier: str, request: Request):
    with request.app.state.db.connection() as db:
        owner_access(db, request, workspace)
        return payload(document_row(db, workspace, identifier))


@router.put('/api/workspaces/{workspace}/documents/{identifier}')
def save_document(workspace: str, identifier: str, body: Save, request: Request):
    with request.app.state.db.connection() as db:
        owner_access(db, request, workspace, True)
        document_row(db, workspace, identifier)
        raise HTTPException(409, LEGACY_READ_ONLY)


@router.post('/api/workspaces/{workspace}/documents/{identifier}/undo')
def undo_document(workspace: str, identifier: str, body: Revision, request: Request):
    with request.app.state.db.connection() as db:
        owner_access(db, request, workspace, True)
        document_row(db, workspace, identifier)
        raise HTTPException(409, LEGACY_READ_ONLY)


@router.post('/api/workspaces/{workspace}/documents/{identifier}/finalize', status_code=201)
def finalize_document(workspace: str, identifier: str, body: Finalize, request: Request):
    with request.app.state.db.connection() as db:
        owner_access(db, request, workspace, True)
        row = document_row(db, workspace, identifier, True)
        check_revision(row, body.revision, True)
        existing = db.execute('SELECT * FROM moa_documents WHERE id=%s', (body.id,)).fetchone()
        if existing:
            if (
                existing['workspace_id'] == workspace
                and existing['status'] == 'final'
                and existing['data'] == row['data']
            ):
                return payload(existing)
            raise HTTPException(409, '확정본 ID가 이미 사용 중이에요.')
        check_count(db, workspace)
        check_document_bytes(db, workspace, row['data'])
        return payload(
            db.execute(
                "INSERT INTO moa_documents(id,workspace_id,status,data) VALUES (%s,%s,'final',%s) RETURNING *",
                (body.id, workspace, Jsonb(row['data'])),
            ).fetchone()
        )


@router.post('/api/workspaces/{workspace}/documents/{identifier}/share')
def share_document(workspace: str, identifier: str, body: Revision, request: Request):
    with request.app.state.db.connection() as db:
        owner_access(db, request, workspace, True)
        row = document_row(db, workspace, identifier, True)
        check_revision(row, body.revision)
        if row['status'] != 'final':
            raise HTTPException(400, '확정본을 저장한 뒤 공유해 주세요.')
        if not row['share_token']:
            row = db.execute(
                'UPDATE moa_documents SET share_token=%s WHERE id=%s RETURNING *',
                (secrets.token_urlsafe(32), identifier),
            ).fetchone()
        return payload(row)


@router.delete('/api/workspaces/{workspace}/documents/{identifier}/share')
def revoke_share(workspace: str, identifier: str, body: Revision, request: Request):
    with request.app.state.db.connection() as db:
        owner_access(db, request, workspace)
        row = document_row(db, workspace, identifier, True)
        check_revision(row, body.revision)
        return payload(
            db.execute('UPDATE moa_documents SET share_token=NULL WHERE id=%s RETURNING *', (identifier,)).fetchone()
        )


@router.delete('/api/workspaces/{workspace}/documents/{identifier}')
def delete_document(workspace: str, identifier: str, body: Revision, request: Request):
    with request.app.state.db.connection() as db:
        owner_access(db, request, workspace, True)
        row = document_row(db, workspace, identifier, True)
        check_revision(row, body.revision)
        db.execute('DELETE FROM moa_documents WHERE id=%s', (identifier,))
        return {'ok': True}


def check_share_token(token):
    if len(token) > 100 or not token.isascii():
        raise HTTPException(404, '공유 문서를 찾을 수 없어요.')


@router.get('/api/document-shares/{token}/access')
def public_document_access(token: str, request: Request):
    check_share_token(token)
    with request.app.state.db.connection() as db:
        if not db.execute("SELECT 1 FROM moa_documents WHERE share_token=%s AND status='final'", (token,)).fetchone():
            raise HTTPException(404, '공유 문서를 찾을 수 없어요.')
    return {'ok': True}


@router.get('/api/document-shares/{token}')
def public_document(token: str, request: Request):
    check_share_token(token)
    with request.app.state.db.connection() as db:
        row = db.execute("SELECT * FROM moa_documents WHERE share_token=%s AND status='final'", (token,)).fetchone()
        if not row:
            raise HTTPException(404, '공유 문서를 찾을 수 없어요.')
        return payload(row, public=True)

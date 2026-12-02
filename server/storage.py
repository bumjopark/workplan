"""Byte budgets complement row counts; callers hold the workspace write lock."""

from fastapi import HTTPException
from psycopg.types.json import Jsonb

DOCUMENT_BYTES = 32 * 1024 * 1024
DOCUMENT_HISTORY_BYTES = 32 * 1024 * 1024
SCHEDULE_HISTORY_BYTES = 16 * 1024 * 1024
SCHEDULE_HISTORY_REVISIONS = 50
SCHEDULE_HISTORY_SHOWN = 30


def check_document_bytes(db, workspace, data, replacing=None):
    size = db.execute(
        '''SELECT coalesce(sum(data_bytes),0) AS n
        FROM moa_documents WHERE workspace_id=%s AND (%s::text IS NULL OR id<>%s)''',
        (workspace, replacing, replacing),
    ).fetchone()['n']
    incoming = db.execute('SELECT octet_length(%s::jsonb::text) AS n', (Jsonb(data),)).fetchone()['n']
    if size + incoming > DOCUMENT_BYTES:
        raise HTTPException(
            413,
            '공간의 문서 보관 용량(32MB)을 넘었어요. 불필요한 초안이나 확정본을 내려받아 정리한 뒤 다시 시도해 주세요.',
        )


def trim_schedule_history(db, workspace):
    db.execute(
        '''WITH ranked AS (
        SELECT revision, row_number() OVER (ORDER BY revision DESC) AS n,
            sum(data_bytes) OVER (ORDER BY revision DESC) AS bytes
        FROM moa_history WHERE workspace_id=%s)
        DELETE FROM moa_history h USING ranked r WHERE h.workspace_id=%s AND h.revision=r.revision
        AND (r.n>%s OR r.bytes>%s)''',
        (workspace, workspace, SCHEDULE_HISTORY_REVISIONS, SCHEDULE_HISTORY_BYTES),
    )


def trim_document_history(db, workspace, count):
    db.execute(
        '''WITH ranked AS (
        SELECT h.document_id,h.revision,
            row_number() OVER (PARTITION BY h.document_id ORDER BY h.revision DESC) AS n,
            sum(h.data_bytes) OVER (ORDER BY h.created_at DESC,h.document_id,h.revision DESC ROWS UNBOUNDED PRECEDING) AS bytes
        FROM moa_document_history h JOIN moa_documents d ON d.id=h.document_id WHERE d.workspace_id=%s)
        DELETE FROM moa_document_history h USING ranked r
        WHERE h.document_id=r.document_id AND h.revision=r.revision AND (r.n>%s OR r.bytes>%s)''',
        (workspace, count, DOCUMENT_HISTORY_BYTES),
    )

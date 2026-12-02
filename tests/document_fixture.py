"""Legacy records from before read-only archival, only for disposable test databases."""

import uuid
from psycopg.types.json import Jsonb
from server.documents import DocumentData, payload


def insert_document(database, workspace, data, *, identifier=None, revision=3, status='draft', share_token=None):
    identifier = identifier or str(uuid.uuid4())
    data = DocumentData(**data).model_dump()
    with database.connection() as db:
        row = db.execute(
            'INSERT INTO moa_documents(id,workspace_id,status,revision,data,share_token) VALUES (%s,%s,%s,%s,%s,%s) RETURNING *',
            (identifier, workspace, status, revision, Jsonb(data), share_token),
        ).fetchone()
        for version in range(1, revision):
            db.execute(
                'INSERT INTO moa_document_history(document_id,revision,data) VALUES (%s,%s,%s)',
                (identifier, version, Jsonb(data)),
            )
        return payload(row)

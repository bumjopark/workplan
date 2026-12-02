CREATE TABLE moa_selfhost_version (version integer PRIMARY KEY);
INSERT INTO moa_selfhost_version VALUES (1);
CREATE TABLE IF NOT EXISTS moa_sessions (
    token_hash text PRIMARY KEY,
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS moa_sessions_expiry ON moa_sessions(expires_at);
CREATE TABLE IF NOT EXISTS moa_workspaces (
    id text PRIMARY KEY,
    owner_id text NOT NULL CHECK (owner_id='owner'),
    kind text NOT NULL CHECK (kind='personal'),
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
    data jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    creation_key uuid UNIQUE,
    creation_fingerprint text,
    created_at timestamptz NOT NULL DEFAULT now(),
    share_token text UNIQUE
);
CREATE TABLE IF NOT EXISTS moa_history (
    workspace_id text NOT NULL REFERENCES moa_workspaces(id) ON DELETE CASCADE,
    revision integer NOT NULL,
    data jsonb NOT NULL,
    description text NOT NULL,
    actor_id text,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id,revision)
);
CREATE TABLE IF NOT EXISTS moa_rate_limits (
    key text PRIMARY KEY,
    count integer NOT NULL,
    expires_at timestamptz NOT NULL
);
ALTER TABLE moa_workspaces ADD COLUMN edit_password_hash text;
ALTER TABLE moa_workspaces ADD COLUMN edit_version integer NOT NULL DEFAULT 0;
CREATE TABLE moa_editor_sessions (
    token_hash text PRIMARY KEY,
    workspace_id text NOT NULL REFERENCES moa_workspaces(id) ON DELETE CASCADE,
    edit_version integer NOT NULL,
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX moa_editor_sessions_workspace ON moa_editor_sessions(workspace_id);
CREATE INDEX moa_editor_sessions_expiry ON moa_editor_sessions(expires_at);
CREATE TABLE moa_documents (
    id text PRIMARY KEY,
    workspace_id text NOT NULL REFERENCES moa_workspaces(id) ON DELETE CASCADE,
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
    status text NOT NULL CHECK (status IN ('draft', 'final')),
    data jsonb NOT NULL,
    share_token text UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (share_token IS NULL OR status = 'final')
);
CREATE INDEX moa_documents_workspace ON moa_documents(workspace_id, updated_at DESC);
CREATE TABLE moa_document_history (
    document_id text NOT NULL REFERENCES moa_documents(id) ON DELETE CASCADE,
    revision integer NOT NULL,
    data jsonb NOT NULL,
    PRIMARY KEY(document_id, revision)
);
ALTER TABLE moa_documents ADD COLUMN data_bytes bigint GENERATED ALWAYS AS (octet_length(data::text)) STORED;
ALTER TABLE moa_document_history ADD COLUMN data_bytes bigint GENERATED ALWAYS AS (octet_length(data::text)) STORED;
ALTER TABLE moa_history ADD COLUMN data_bytes bigint GENERATED ALWAYS AS (octet_length(data::text)) STORED;
ALTER TABLE moa_document_history ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX moa_rate_limits_expiry ON moa_rate_limits(expires_at);

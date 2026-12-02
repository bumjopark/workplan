from pathlib import Path

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool


class Database:
    def __init__(self, url):
        # API work and periodic cleanup share this pool. Leave queue room for
        # maintenance alongside the HTTP thread pool; keep actual DB clients at 8.
        self.pool = ConnectionPool(
            url,
            min_size=1,
            max_size=8,
            timeout=5,
            max_waiting=64,
            open=False,
            kwargs={
                "row_factory": dict_row,
                "connect_timeout": 5,
                "options": "-c statement_timeout=15000 -c lock_timeout=5000",
            },
        )

    def open(self):
        self.pool.open(wait=True, timeout=10)
        try:
            with self.connection() as db:
                db.execute("SELECT pg_advisory_xact_lock(810055432)")
                if db.execute("SELECT to_regclass('moa_selfhost_version') AS table_name").fetchone()['table_name']:
                    version = db.execute("SELECT max(version) AS n FROM moa_selfhost_version").fetchone()['n']
                    if version != 1:
                        raise RuntimeError("Unsupported self-hosted database version")
                elif db.execute("SELECT 1 FROM pg_tables WHERE schemaname = current_schema() LIMIT 1").fetchone():
                    raise RuntimeError("Use a separate, empty database for the self-hosted installation")
                else:
                    db.execute(Path(__file__).with_name("schema.sql").read_text())
        except Exception:
            self.pool.close()
            raise

    def close(self):
        self.pool.close()

    def connection(self):
        return self.pool.connection()

    def cleanup(self):
        with self.connection() as db:
            for table in ("moa_sessions", "moa_editor_sessions", "moa_rate_limits"):
                db.execute(f"DELETE FROM {table} WHERE expires_at < now()")

"""Disposable PostgreSQL cluster. No TCP listener or existing database is used."""

import contextlib
import os
from pathlib import Path
import subprocess
import tempfile
import shutil
import unittest

import psycopg


@contextlib.contextmanager
def temporary_postgres():
    binaries = Path(
        os.getenv("PG_BIN")
        or (subprocess.check_output(["pg_config", "--bindir"], text=True).strip() if shutil.which("pg_config") else "")
    )
    if not (binaries / "initdb").is_file():
        raise RuntimeError("PostgreSQL binaries required; set PG_BIN")
    with tempfile.TemporaryDirectory(prefix="moa-postgres-test-") as folder:
        root = Path(folder)
        data = root / "db"
        subprocess.run(
            [str(binaries / "initdb"), "-D", str(data), "--auth=trust", "--username=moa", "--no-locale", "-E", "UTF8"],
            check=True,
            capture_output=True,
        )
        subprocess.run(
            [
                str(binaries / "pg_ctl"),
                "-D",
                str(data),
                "-l",
                str(root / "postgres.log"),
                "-o",
                f"-h '' -k {root} -p 55439 -F",
                "-w",
                "start",
            ],
            check=True,
            capture_output=True,
        )
        try:
            yield f"dbname=postgres user=moa host={root} port=55439"
        finally:
            subprocess.run(
                [str(binaries / "pg_ctl"), "-D", str(data), "-m", "fast", "-w", "stop"], check=True, capture_output=True
            )


class PostgresTestCase(unittest.TestCase):
    """One disposable cluster per test class, emptied before every test."""

    @classmethod
    def setUpClass(cls):
        cls.cluster = temporary_postgres()
        cls.url = cls.cluster.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.cluster.__exit__(None, None, None)

    def setUp(self):
        with psycopg.connect(self.url) as db:
            db.execute('DROP SCHEMA public CASCADE; CREATE SCHEMA public')

"""Run the UI and API together, with a private local PostgreSQL or DATABASE_URL."""

import errno
import logging
import os
import re
import select
import shlex
import shutil
import signal
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, contextmanager, nullcontext
from pathlib import Path
from threading import Event

import uvicorn
from dotenv import load_dotenv
from psycopg.conninfo import make_conninfo
from .config import Settings
from .product import create_app

ROOT = Path(__file__).resolve().parents[1]


def check_postgres_version(pg_bin, version_file):
    cluster = version_file.read_text().strip()
    hint = f'Set PG_BIN to the PostgreSQL {cluster} bin directory.'
    try:
        version = subprocess.check_output([pg_bin / 'postgres', '--version'], text=True).strip()
    except FileNotFoundError:
        raise SystemExit(f'PostgreSQL server executable missing in {pg_bin}. {hint}') from None
    # Before PostgreSQL 10 the major version included the first two components.
    match = re.match(r'postgres \(PostgreSQL\) (\d{2,}|\d\.\d+)', version)
    if not match:
        raise SystemExit(f'Could not determine the PostgreSQL major version in {pg_bin}: {version}. {hint}')
    if match[1] != cluster:
        raise SystemExit(
            f'PostgreSQL cluster major version {cluster} does not match binary major version {match[1]} in {pg_bin}. '
            f'{hint}'
        )


def postmaster_exit_check(data, handles):
    try:
        with (data / 'postmaster.pid').open() as pid_file:
            pid = int(pid_file.readline())
        if hasattr(os, 'pidfd_open'):
            fd = os.pidfd_open(pid)
            handles.callback(os.close, fd)
            poll = select.poll()
            poll.register(fd, select.POLLIN)
            return lambda: bool(poll.poll(0))
    except (FileNotFoundError, ProcessLookupError):
        return lambda: True
    except OSError as error:
        if error.errno != errno.ENOSYS:
            raise

    # macOS and older Linux kernels lack pidfds. Distinguish zombies and reused PIDs.
    def start_time():
        result = subprocess.run(
            ['ps', '-p', str(pid), '-o', 'stat=', '-o', 'lstart='], stdout=subprocess.PIPE, text=True
        )
        if result.returncode == 1:
            return None
        result.check_returncode()
        state, started = result.stdout.split(maxsplit=1)
        return None if state.startswith('Z') else started

    started = start_time()
    return lambda: started is None or start_time() != started


@contextmanager
def local_database():
    import fcntl

    pg_bin = Path(os.getenv('PG_BIN') or subprocess.check_output(['pg_config', '--bindir'], text=True).strip())
    data = ROOT / 'data' / 'postgres'
    data.parent.mkdir(exist_ok=True)
    with (
        (data.parent / '.moa.lock').open('a') as lock,
        tempfile.TemporaryDirectory(prefix='moa-db-') as sock,
        ExitStack() as handles,
    ):
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit('This installation is already running.') from None
        version_file = data / 'PG_VERSION'
        if version_file.is_file():
            check_postgres_version(pg_bin, version_file)
        else:
            subprocess.run(
                [
                    str(pg_bin / 'initdb'),
                    '-D',
                    str(data),
                    '-U',
                    'moa',
                    '--encoding=UTF8',
                    '--no-locale',
                    '--auth=trust',
                ],
                check=True,
            )
        ctl = [str(pg_bin / 'pg_ctl'), '-D', str(data), '-w']
        # The trust-authenticated database listens only inside this private 0700 socket directory.
        options = shlex.join(['-h', '', '-k', sock, '-p', '5432'])
        subprocess.run([*ctl, '-l', str(data / 'server.log'), '-o', options, 'start'], check=True)
        failed = False

        def stop_postgres():
            if not failed:
                subprocess.run([*ctl, '-m', 'fast', 'stop'], check=True)

        handles.callback(stop_postgres)
        check_exit = postmaster_exit_check(data, handles)

        def postmaster_exited():
            nonlocal failed
            if not failed and check_exit():
                logging.getLogger('uvicorn.error').error('Private PostgreSQL exited unexpectedly. Shutting down.')
                failed = True
            return failed

        try:
            yield make_conninfo(host=sock, port=5432, dbname='postgres', user='moa'), postmaster_exited
        finally:
            if postmaster_exited():
                raise SystemExit(1)


def main():
    os.chdir(ROOT)
    load_dotenv(os.environ.get('MOA_ENV_FILE', '.env'))
    if not (ROOT / 'dist/index.html').is_file():
        raise SystemExit('Build the UI first with npm ci and npm run build.')
    external = os.environ.get('DATABASE_URL')
    if not external and not (os.getenv('PG_BIN') or shutil.which('pg_config')):
        raise SystemExit('Install PostgreSQL and set PG_BIN, or configure DATABASE_URL.')

    # Let SIGTERM unwind the database context after Uvicorn finishes serving.
    def terminate(signum, frame):
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, terminate)
    with nullcontext((external, None)) if external else local_database() as (url, postmaster_exited):
        os.environ['DATABASE_URL'] = url
        settings = Settings.from_env()
        config = uvicorn.Config(
            create_app(settings),
            host=os.getenv('MOA_HOST', '127.0.0.1'),
            port=int(os.getenv('MOA_PORT', '8100')),
            forwarded_allow_ips=os.getenv('MOA_TRUSTED_PROXIES', ''),
            access_log=False,
        )
        server = uvicorn.Server(config)
        done = Event()

        def watch_postmaster():
            try:
                while not done.is_set() and not postmaster_exited():
                    done.wait(3)
            finally:
                server.should_exit = True

        with ThreadPoolExecutor(max_workers=1) as executor:
            watcher = None
            try:
                if postmaster_exited:
                    watcher = executor.submit(watch_postmaster)
                server.run()
            except KeyboardInterrupt:
                pass
            finally:
                done.set()
                if watcher:
                    watcher.result()


if __name__ == '__main__':
    main()

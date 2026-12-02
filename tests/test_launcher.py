import errno
import os
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import unittest


ROOT = Path(__file__).resolve().parents[1]
PG_BIN = Path('/usr/lib/postgresql/16/bin')


class LauncherTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        shutil.copytree(ROOT / 'server', self.root / 'server', ignore=shutil.ignore_patterns('__pycache__'))
        (self.root / 'shared').symlink_to(ROOT / 'shared', target_is_directory=True)
        (self.root / 'dist').mkdir()
        (self.root / 'dist/index.html').touch()
        env_file = self.root / 'launcher.env'
        env_file.write_text(f'AUTH_SECRET={"x" * 32}\nMOA_OWNER_PASSWORD=launcher-test\n')
        self.env = {
            'PATH': os.environ['PATH'],
            'LC_ALL': 'C',
            'MOA_ENV_FILE': str(env_file),
            'MOA_HOST': '127.0.0.1',
            'MOA_PORT': '18100',
            'PG_BIN': str(PG_BIN),
            'TMPDIR': str(self.root),
            'PYTHONDONTWRITEBYTECODE': '1',
        }
        self.data = self.root / 'data/postgres'
        self.command = [sys.executable, '-m', 'server.run']

    def run_with_stub_cluster(self, binary_version):
        self.data.mkdir(parents=True)
        (self.data / 'PG_VERSION').write_text('16\n')
        binaries = self.root / 'bin'
        binaries.mkdir()
        scripts = {'pg_ctl': 'printf "%s\\n" "$@" > pg_ctl_args\nexit 42'}
        if binary_version:
            scripts['postgres'] = (
                f'test "$1" = --version || exit 2\necho "postgres (PostgreSQL) {binary_version} (Debian build)"'
            )
        for name, body in scripts.items():
            executable = binaries / name
            executable.write_text(f'#!/bin/sh\n{body}\n')
            executable.chmod(0o755)
        self.env['PG_BIN'] = str(binaries)
        return subprocess.run(self.command, cwd=self.root, env=self.env, capture_output=True, text=True, timeout=10)

    def test_version_mismatch_stops_before_pg_ctl(self):
        result = self.run_with_stub_cluster('17.2')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('cluster major version 16', result.stderr)
        self.assertIn('binary major version 17', result.stderr)
        self.assertIn(self.env['PG_BIN'], result.stderr)
        self.assertIn('Set PG_BIN to the PostgreSQL 16 bin directory', result.stderr)
        self.assertFalse((self.root / 'pg_ctl_args').exists())

    def test_client_only_directory_reports_missing_server(self):
        result = self.run_with_stub_cluster(None)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(f'server executable missing in {self.env["PG_BIN"]}', result.stderr)
        self.assertIn('Set PG_BIN to the PostgreSQL 16 bin directory', result.stderr)
        self.assertFalse((self.root / 'pg_ctl_args').exists())

    def test_matching_major_reaches_pg_ctl_start(self):
        result = self.run_with_stub_cluster('16.11')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('42', result.stderr)
        self.assertEqual((self.root / 'pg_ctl_args').read_text().splitlines()[-1], 'start')

    def cleanup_launcher(self, launcher):
        if launcher.poll() is None:
            launcher.terminate()
            try:
                launcher.wait(timeout=5)
            except subprocess.TimeoutExpired:
                launcher.kill()
                launcher.wait(timeout=5)
        try:
            with (self.data / 'postmaster.pid').open() as pid_file:
                pid = pid_file.readline().strip()
        except FileNotFoundError:
            return
        # SIGKILL leaves a stale PID file. Only stop a surviving copy of this test's server.
        command = subprocess.run(['ps', '-p', pid, '-o', 'args='], capture_output=True, text=True)
        if str(self.data) in command.stdout:
            subprocess.run(
                [PG_BIN / 'pg_ctl', '-D', self.data, '-w', '-t', '5', '-m', 'immediate', 'stop'],
                capture_output=True,
                check=True,
                timeout=8,
            )

    def start_launcher(self):
        for offset in range(100):
            port = 18100 + (os.getpid() + offset) % 100
            with socket.socket() as probe:
                try:
                    probe.bind(('127.0.0.1', port))
                except OSError as error:
                    if error.errno != errno.EADDRINUSE:
                        raise
                    continue
                self.env.update(MOA_PORT=str(port), PUBLIC_SITE_URL=f'http://127.0.0.1:{port}')
                break
        else:
            self.fail('No available launcher test port in 18100–18199')
        self.log = self.root / 'launcher.log'
        with self.log.open('w') as output:
            launcher = subprocess.Popen(self.command, cwd=self.root, env=self.env, stdout=output, stderr=output)
        self.addCleanup(self.cleanup_launcher, launcher)
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline and launcher.poll() is None:
            if 'Uvicorn running on' in self.log.read_text():
                break
            time.sleep(0.05)
        else:
            self.fail(f'Launcher did not start:\n{self.log.read_text()}')
        lines = (self.data / 'postmaster.pid').read_text().splitlines()
        pid = int(lines[0])
        self.socket_dir = Path(lines[4])
        self.assertTrue(self.socket_dir.is_dir())
        workers = subprocess.check_output(['ps', '--ppid', str(pid), '-o', 'pid='], text=True).split()
        self.postgres_pids = ','.join([str(pid), *workers])
        return launcher, pid

    def assert_shutdown(self):
        self.assertIn('Application shutdown complete', self.log.read_text())
        self.assertFalse(self.socket_dir.exists())
        states = subprocess.run(['ps', '-p', self.postgres_pids, '-o', 'stat='], capture_output=True, text=True)
        self.assertIn(states.returncode, (0, 1), states.stderr)
        self.assertTrue(all(state.startswith('Z') for state in states.stdout.split()), states.stdout)

    @unittest.skipUnless((PG_BIN / 'postgres').is_file(), 'requires system PostgreSQL 16')
    def test_postmaster_death_exits_with_failure(self):
        launcher, pid = self.start_launcher()
        os.kill(pid, signal.SIGKILL)
        self.assertGreater(launcher.wait(timeout=15), 0)
        self.assertEqual(self.log.read_text().count('Private PostgreSQL exited unexpectedly'), 1)
        self.assert_shutdown()

    @unittest.skipUnless((PG_BIN / 'postgres').is_file(), 'requires system PostgreSQL 16')
    def test_sigterm_stops_postgres_and_exits_zero(self):
        launcher, _ = self.start_launcher()
        launcher.terminate()
        self.assertEqual(launcher.wait(timeout=15), 0, self.log.read_text())
        self.assertNotIn('Private PostgreSQL exited unexpectedly', self.log.read_text())
        self.assertIn('received fast shutdown request', (self.data / 'server.log').read_text())
        self.assertFalse((self.data / 'postmaster.pid').exists())
        self.assert_shutdown()

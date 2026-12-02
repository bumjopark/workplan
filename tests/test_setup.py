from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


class SetupTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        scripts = self.root / 'scripts'
        scripts.mkdir()
        self.setup_script = scripts / 'setup.sh'
        shutil.copyfile(Path(__file__).resolve().parents[1] / 'scripts/setup.sh', self.setup_script)
        # Use a different patch level to verify setup reads the project's minimum.
        (self.root / 'package.json').write_text('{"engines":{"node":">=22.12.3"}}')
        self.bin = self.root / 'bin'
        self.bin.mkdir()
        (self.bin / 'dirname').symlink_to(shutil.which('dirname'))
        self.stub(
            'python',
            r'''if [ "$1" = "-m" ]; then
    printf '%s\n' "$@" > python-call
    exit 42
fi
exec "$TEST_PYTHON" "$@"
''',
        )

    def stub(self, name, body):
        path = self.bin / name
        path.write_text('#!/bin/sh\n' + body)
        path.chmod(0o755)

    def run_setup(self):
        return subprocess.run(
            ['/bin/sh', self.setup_script],
            cwd=self.bin,
            env={
                'PATH': str(self.bin),
                'PYTHON': str(self.bin / 'python'),
                'TEST_PYTHON': sys.executable,
            },
            capture_output=True,
            text=True,
        )

    def assert_rejected(self, message):
        before = set(self.root.rglob('*'))
        result = self.run_setup()
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, '')
        self.assertIn(message, result.stderr)
        self.assertIn('22.12.3', result.stderr)
        self.assertEqual(set(self.root.rglob('*')), before)

    def test_old_node(self):
        for version in ('v18.19.1', 'v22.9.9', 'v22.12.2'):
            with self.subTest(version=version):
                self.stub('node', f'echo {version}\n')
                self.assert_rejected(version)

    def test_missing_node(self):
        self.assert_rejected('Node.js was not found')

    def test_supported_node_reaches_venv(self):
        for version in ('v22.12.3', 'v22.13.0', 'v24.22.3'):
            with self.subTest(version=version):
                self.stub('node', f'echo {version}\n')
                result = self.run_setup()
                self.assertEqual(result.returncode, 42, result.stderr)
                self.assertEqual((result.stdout, result.stderr), ('', ''))
                self.assertEqual((self.root / 'python-call').read_text().splitlines(), ['-m', 'venv', '.venv'])

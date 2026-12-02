#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
"${PYTHON:-python3}" -B - <<'PY'
import json
import re
import subprocess
import sys

with open("package.json", encoding="utf-8") as package:
    minimum = json.load(package)["engines"]["node"].removeprefix(">=")
install = f"Install Node.js {minimum} or later."
try:
    found = subprocess.check_output(["node", "--version"], text=True).strip()
except FileNotFoundError:
    sys.exit(f"Node.js was not found. {install}")

version = re.fullmatch(r"v(\d+)\.(\d+)\.(\d+)(?:\+[0-9A-Za-z.-]+)?", found)
if not version or tuple(map(int, version.groups())) < tuple(map(int, minimum.split("."))):
    sys.exit(f"Found Node.js {found}. {install}")
PY

"${PYTHON:-python3}" -m venv .venv
.venv/bin/python -m pip install -r requirements.lock
npm ci --include=dev
npm run build
.venv/bin/python scripts/init_env.py

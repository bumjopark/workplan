"""Checked-in Korean public holidays shared with the browser bundle."""

import json
from pathlib import Path


def korean_holidays():
    path = Path(__file__).resolve().parent.parent / 'shared' / 'korean_holidays.json'
    return json.loads(path.read_text(encoding='utf-8'))

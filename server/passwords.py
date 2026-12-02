"""Bounded Argon2id work. Plaintext passwords never leave the request handler."""

import json
from contextlib import contextmanager
from pathlib import Path
from threading import BoundedSemaphore
from typing import Annotated

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import HTTPException
from pydantic import Field

POLICY = json.loads((Path(__file__).resolve().parent.parent / 'shared/auth_contract.json').read_text())
# Request bodies bound submitted secrets; new passwords are checked against the full policy separately.
Password = Annotated[str, Field(min_length=1, max_length=POLICY['maximumPasswordLength'])]
hasher = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=1)
slots = BoundedSemaphore(2)
COMMON_PASSWORDS = frozenset(Path(__file__).with_name('common_passwords.txt').read_text().splitlines())


@contextmanager
def hashing_slot():
    if not slots.acquire(timeout=3):
        raise HTTPException(
            503, '비밀번호 처리 요청이 잠시 몰리고 있어요. 잠시 후 다시 시도해 주세요.', headers={'Retry-After': '2'}
        )
    try:
        yield
    finally:
        slots.release()


def hash_password(password):
    if not POLICY['minimumPasswordLength'] <= len(password) <= POLICY['maximumPasswordLength']:
        raise HTTPException(
            400, f"비밀번호는 {POLICY['minimumPasswordLength']}~{POLICY['maximumPasswordLength']}자로 입력해 주세요."
        )
    if (
        not password.strip()
        or len(set(password)) == 1
        or password.strip().casefold() in COMMON_PASSWORDS
        or password.casefold()
        in {
            'passwordpassword',
            'passwordpassword123',
            '123456789012345',
            '1234567890123456',
            'qwertyuiopasdfgh',
            'qwertyuiopasdfghjkl',
        }
    ):
        raise HTTPException(400, '쉽게 추측할 수 있는 비밀번호예요. 다른 비밀번호를 입력해 주세요.')
    with hashing_slot():
        return hasher.hash(password)


def verify_password(encoded, password):
    with hashing_slot():
        try:
            matched = hasher.verify(encoded, password)
            return bool(encoded and matched)
        except (InvalidHashError, VerificationError):
            return False

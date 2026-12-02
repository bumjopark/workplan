"""Create a private installation config once. Never print credentials or overwrite a config."""

import os
from pathlib import Path
import secrets

root = Path(__file__).resolve().parents[1]
config = (root / '.env.example').read_text()
for key in ('MOA_OWNER_PASSWORD', 'AUTH_SECRET'):
    config = config.replace(f'{key}=\n', f'{key}={secrets.token_urlsafe(32)}\n')
try:
    fd = os.open(root / '.env', os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
except FileExistsError:
    print('Existing .env preserved.')
else:
    with os.fdopen(fd, 'w') as output:
        output.write(config)
    print('Created .env. Use its MOA_OWNER_PASSWORD to sign in.')

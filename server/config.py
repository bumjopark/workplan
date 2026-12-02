"""Settings for one self-hosted instance."""

import os
from dataclasses import dataclass, field, replace
from urllib.parse import urlparse
from dotenv import load_dotenv


@dataclass(frozen=True)
class Settings:
    database_url: str = field(repr=False)
    auth_secret: str = field(repr=False)
    owner_password: str = field(repr=False)
    site_url: str = "http://localhost:8100"
    rate_limits: bool = True
    allow_http: bool = False

    @property
    def secure(self):
        return self.site_url.startswith("https://")

    @property
    def cookie_name(self):
        return "__Host-moa_session" if self.secure else "moa_session"

    def validate(self):
        parsed = urlparse(self.site_url)
        if (
            parsed.scheme not in {"http", "https"}
            or not parsed.hostname
            or parsed.hostname in {"0.0.0.0", "::"}
            or parsed.port == 0
            or parsed.path not in {"", "/"}
            or parsed.username is not None
            or parsed.password is not None
            or parsed.query
            or parsed.fragment
        ):
            raise ValueError("PUBLIC_SITE_URL must be a browser origin, e.g. http://localhost:8100")
        if parsed.scheme == "http" and parsed.hostname not in {"localhost", "127.0.0.1", "::1"} and not self.allow_http:
            raise ValueError("Use HTTPS or explicitly set MOA_ALLOW_HTTP=true for a trusted LAN")
        if not self.database_url or len(self.auth_secret) < 32 or not 8 <= len(self.owner_password) <= 128:
            raise ValueError("Set DATABASE_URL, AUTH_SECRET (32+ characters) and MOA_OWNER_PASSWORD (8–128 characters)")
        host = parsed.hostname.encode('idna').decode('ascii')
        if ':' in host:
            host = f'[{host}]'
        if parsed.port is not None and parsed.port != {'http': 80, 'https': 443}[parsed.scheme]:
            host += f':{parsed.port}'
        return replace(self, site_url=f'{parsed.scheme}://{host}')

    @classmethod
    def from_env(cls):
        load_dotenv(os.environ.get("MOA_ENV_FILE", ".env"), override=False)
        return cls(
            os.getenv("DATABASE_URL", ""),
            os.getenv("AUTH_SECRET", ""),
            os.getenv("MOA_OWNER_PASSWORD", ""),
            os.getenv("PUBLIC_SITE_URL", "http://localhost:8100").rstrip("/"),
            allow_http=os.getenv("MOA_ALLOW_HTTP", "").lower() == "true",
        ).validate()

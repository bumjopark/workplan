import hashlib
import hmac
from ipaddress import ip_address, ip_network

from fastapi import HTTPException


def digest(secret, value):
    return hmac.new(secret.encode(), value.encode(), hashlib.sha256).hexdigest()


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def owner_session_hash(settings, token):
    # Changing either installation secret invalidates previously issued owner cookies.
    key = digest(settings.auth_secret, settings.owner_password)
    return digest(key, token)


def current_user(request):
    token = request.cookies.get(request.app.state.settings.cookie_name, '')
    if not token or len(token) > 200:
        return None
    with request.app.state.db.connection() as db:
        return session_user(db, request)


def session_user(db, request):
    token = request.cookies.get(request.app.state.settings.cookie_name, "")
    if not token or len(token) > 200:
        return None
    found = db.execute(
        "SELECT 1 FROM moa_sessions WHERE token_hash=%s AND expires_at>now()",
        (owner_session_hash(request.app.state.settings, token),),
    ).fetchone()
    return {"id": "owner"} if found else None


def require_user(request):
    user = current_user(request)
    if not user:
        raise HTTPException(401, "로그인이 필요해요.")
    return user


def rate_limit(request, key, maximum, seconds, *, charge=True):
    settings = request.app.state.settings
    if not settings.rate_limits:
        return
    hashed = digest(settings.auth_secret, key)
    with request.app.state.db.connection() as db:
        if not charge:
            row = db.execute(
                "SELECT count FROM moa_rate_limits WHERE key=%s AND expires_at>now()", (hashed,)
            ).fetchone()
            if not row or row["count"] < maximum:
                return
            raise HTTPException(
                429, "요청이 많아요. 잠시 후 다시 시도해 주세요.", headers={"Retry-After": str(seconds)}
            )
        row = db.execute(
            """INSERT INTO moa_rate_limits(key,count,expires_at) VALUES (%s,%s,now()+%s*interval '1 second')
            ON CONFLICT(key) DO UPDATE SET count=CASE WHEN moa_rate_limits.expires_at<=now() THEN excluded.count ELSE moa_rate_limits.count+excluded.count END,
            expires_at=CASE WHEN moa_rate_limits.expires_at<=now() THEN excluded.expires_at ELSE moa_rate_limits.expires_at END RETURNING count""",
            (hashed, int(charge), seconds),
        ).fetchone()
    if row["count"] > maximum:
        raise HTTPException(429, "요청이 많아요. 잠시 후 다시 시도해 주세요.", headers={"Retry-After": str(seconds)})


def client_ip(request):
    # Uvicorn processes forwarded addresses only from configured trusted proxies.
    peer = request.client.host if request.client else "local"
    try:
        address = ip_address(peer)
        if address.version == 6 and address.ipv4_mapped:
            address = address.ipv4_mapped
        # Privacy addresses within one IPv6 subnet share the same abuse budget.
        return str(ip_network(f'{address}/64', strict=False)) if address.version == 6 else str(address)
    except ValueError:
        return peer[:100]

import base64
import hashlib
import hmac
import json
import secrets
import time
import uuid
from functools import lru_cache
from typing import Any

import redis
from redis.exceptions import RedisError

from app.config import settings
from app.core.errors import APIError

SCRYPT_N = 16384
SCRYPT_R = 8
SCRYPT_P = 1
SCRYPT_KEY_LEN = 32

RATE_LIMIT_WINDOW_SECONDS = 60
MAX_ATTEMPTS_PER_ACCOUNT = 5
MAX_ATTEMPTS_PER_IP = 15

_TOKEN_ISSUER = "llm-usage-gateway"
_REVOKED_PREFIX = "auth:revoked:"
_RATE_PREFIX = "auth:rl:"
_MEMORY_RATE_STORE: dict[str, list[float]] = {}


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


def hash_password(password: str) -> str:
    """Hash a plaintext password using memory-hard scrypt with a random salt."""
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        dklen=SCRYPT_KEY_LEN,
    )
    return (
        f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}"
        f"${_b64url_encode(salt)}${_b64url_encode(derived)}"
    )


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify a plaintext password against a stored scrypt hash in constant time."""
    try:
        algo, n_str, r_str, p_str, salt_b64, hash_b64 = stored_hash.split("$", 5)
        if algo != "scrypt":
            return False
        salt = _b64url_decode(salt_b64)
        expected = _b64url_decode(hash_b64)
        derived = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=int(n_str),
            r=int(r_str),
            p=int(p_str),
            dklen=len(expected),
        )
        return hmac.compare_digest(derived, expected)
    except Exception:
        return False


_DUMMY_PASSWORD_HASH = hash_password("timing-padding-dummy-secret-01")


def verify_dummy_password(password: str) -> None:
    """Run constant-time scrypt verification when an email is unknown."""
    verify_password(password, _DUMMY_PASSWORD_HASH)


@lru_cache(maxsize=1)
def get_redis_client() -> redis.Redis:
    return redis.from_url(
        settings.redis_url,
        decode_responses=True,
        socket_connect_timeout=1.5,
        socket_timeout=1.5,
    )


def create_access_token(
    user_id: str,
    email: str,
    tenant_id: str,
    expires_minutes: int | None = None,
) -> tuple[str, str, int]:
    """Create a signed HS256 JWT access token returning (token, jti, exp)."""
    now = int(time.time())
    ttl_minutes = expires_minutes or settings.access_token_expire_minutes
    exp = now + max(1, ttl_minutes) * 60
    jti = uuid.uuid4().hex

    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "sub": user_id,
        "email": email,
        "tenant_id": tenant_id,
        "iss": _TOKEN_ISSUER,
        "iat": now,
        "exp": exp,
        "jti": jti,
    }

    header_seg = _b64url_encode(
        json.dumps(header, separators=(",", ":"), sort_keys=True).encode("utf-8")
    )
    payload_seg = _b64url_encode(
        json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    )
    signing_input = f"{header_seg}.{payload_seg}".encode("ascii")
    signature = hmac.new(
        settings.secret_key.encode("utf-8"), signing_input, hashlib.sha256
    ).digest()
    return f"{header_seg}.{payload_seg}.{_b64url_encode(signature)}", jti, exp


def is_token_revoked(jti: str) -> bool:
    try:
        client = get_redis_client()
        return bool(client.exists(f"{_REVOKED_PREFIX}{jti}"))
    except RedisError:
        return False


def revoke_token(jti: str, exp: int) -> None:
    ttl = max(1, exp - int(time.time()))
    try:
        client = get_redis_client()
        client.setex(f"{_REVOKED_PREFIX}{jti}", ttl, "1")
    except RedisError:
        pass


def decode_access_token(token: str) -> dict[str, Any]:
    """Verify JWT signature, claims, expiry, and revocation status."""
    parts = token.split(".")
    if len(parts) != 3:
        raise APIError("UNAUTHORIZED", "Invalid or missing authentication.", 401)

    header_seg, payload_seg, sig_seg = parts
    try:
        header = json.loads(_b64url_decode(header_seg).decode("utf-8"))
        if not isinstance(header, dict) or header.get("alg") != "HS256":
            raise APIError("UNAUTHORIZED", "Invalid or missing authentication.", 401)

        signing_input = f"{header_seg}.{payload_seg}".encode("ascii")
        expected_sig = hmac.new(
            settings.secret_key.encode("utf-8"), signing_input, hashlib.sha256
        ).digest()
        provided_sig = _b64url_decode(sig_seg)
        if not hmac.compare_digest(expected_sig, provided_sig):
            raise APIError("UNAUTHORIZED", "Invalid or missing authentication.", 401)

        payload = json.loads(_b64url_decode(payload_seg).decode("utf-8"))
    except APIError:
        raise
    except Exception as exc:
        raise APIError(
            "UNAUTHORIZED", "Invalid or missing authentication.", 401
        ) from exc

    if not isinstance(payload, dict):
        raise APIError("UNAUTHORIZED", "Invalid or missing authentication.", 401)

    now = int(time.time())
    exp = payload.get("exp")
    if (
        payload.get("iss") != _TOKEN_ISSUER
        or not isinstance(exp, int)
        or exp <= now
        or not isinstance(payload.get("sub"), str)
        or not isinstance(payload.get("tenant_id"), str)
        or not isinstance(payload.get("jti"), str)
    ):
        raise APIError("UNAUTHORIZED", "Invalid or expired authentication token.", 401)

    if is_token_revoked(payload["jti"]):
        raise APIError("UNAUTHORIZED", "Authentication token has been revoked.", 401)

    return payload


def _check_redis_counter(key: str, limit: int) -> tuple[bool, int]:
    client = get_redis_client()
    count_raw = client.get(key)
    count = int(count_raw) if count_raw else 0
    if count >= limit:
        ttl = client.ttl(key)
        return False, max(1, int(ttl) if ttl and ttl > 0 else RATE_LIMIT_WINDOW_SECONDS)
    return True, 0


def _check_memory_counter(key: str, limit: int, now: float) -> tuple[bool, int]:
    timestamps = [
        ts for ts in _MEMORY_RATE_STORE.get(key, []) if now - ts < RATE_LIMIT_WINDOW_SECONDS
    ]
    _MEMORY_RATE_STORE[key] = timestamps
    if len(timestamps) >= limit:
        retry = int(max(1.0, RATE_LIMIT_WINDOW_SECONDS - (now - timestamps[0])))
        return False, retry
    return True, 0


def enforce_login_rate_limit(client_ip: str, email: str) -> None:
    """Block brute-force login attempts per account and per IP."""
    acct_key = f"{_RATE_PREFIX}acct:{client_ip}:{email}"
    ip_key = f"{_RATE_PREFIX}ip:{client_ip}"

    try:
        allowed_acct, retry_acct = _check_redis_counter(
            acct_key, MAX_ATTEMPTS_PER_ACCOUNT
        )
        if not allowed_acct:
            raise APIError(
                "RATE_LIMIT_EXCEEDED",
                f"Too many failed login attempts. Try again in {retry_acct} seconds.",
                429,
                headers={"Retry-After": str(retry_acct)},
            )
        allowed_ip, retry_ip = _check_redis_counter(ip_key, MAX_ATTEMPTS_PER_IP)
        if not allowed_ip:
            raise APIError(
                "RATE_LIMIT_EXCEEDED",
                f"Too many failed login attempts. Try again in {retry_ip} seconds.",
                429,
                headers={"Retry-After": str(retry_ip)},
            )
    except APIError:
        raise
    except RedisError:
        now = time.time()
        for key, limit in (
            (acct_key, MAX_ATTEMPTS_PER_ACCOUNT),
            (ip_key, MAX_ATTEMPTS_PER_IP),
        ):
            allowed, retry = _check_memory_counter(key, limit, now)
            if not allowed:
                raise APIError(
                    "RATE_LIMIT_EXCEEDED",
                    f"Too many failed login attempts. Try again in {retry} seconds.",
                    429,
                    headers={"Retry-After": str(retry)},
                )


def record_failed_login(client_ip: str, email: str) -> None:
    acct_key = f"{_RATE_PREFIX}acct:{client_ip}:{email}"
    ip_key = f"{_RATE_PREFIX}ip:{client_ip}"
    try:
        client = get_redis_client()
        pipe = client.pipeline()
        for key in (acct_key, ip_key):
            pipe.incr(key)
            pipe.expire(key, RATE_LIMIT_WINDOW_SECONDS, nx=True)
        pipe.execute()
    except RedisError:
        now = time.time()
        for key in (acct_key, ip_key):
            timestamps = [
                ts
                for ts in _MEMORY_RATE_STORE.get(key, [])
                if now - ts < RATE_LIMIT_WINDOW_SECONDS
            ]
            timestamps.append(now)
            _MEMORY_RATE_STORE[key] = timestamps


def clear_login_rate_limit(client_ip: str, email: str) -> None:
    acct_key = f"{_RATE_PREFIX}acct:{client_ip}:{email}"
    try:
        get_redis_client().delete(acct_key)
    except RedisError:
        _MEMORY_RATE_STORE.pop(acct_key, None)

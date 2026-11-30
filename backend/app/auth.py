import hashlib
import hmac
import os
import secrets
import time
from datetime import timedelta

import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import delete, func, select

from .db import HOSTED, Attempt, SessionLocal, User, now

JWT_SECRET = os.environ.get("JWT_SECRET", "")
if not JWT_SECRET:
    if HOSTED:
        # A random per-instance secret would sign out users at random across serverless instances.
        raise RuntimeError("JWT_SECRET must be set in production")
    JWT_SECRET = secrets.token_urlsafe(32)  # dev only: tokens reset on restart
JWT_TTL = 60 * 60 * 12
bearer = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, salt, digest = stored.split("$")
    except ValueError:
        return False
    test = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1)
    return hmac.compare_digest(test.hex(), digest)


def issue_token(user: User) -> str:
    now = int(time.time())
    return jwt.encode({"sub": str(user.id), "iat": now, "exp": now + JWT_TTL}, JWT_SECRET, algorithm="HS256")


def current_user(creds: HTTPAuthorizationCredentials | None = Depends(bearer)) -> User:
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Missing bearer token")
    try:
        payload = jwt.decode(creds.credentials, JWT_SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or expired token") from None
    with SessionLocal() as db:
        user = db.get(User, int(payload["sub"]))
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "User no longer exists")
    return user


def client_ip(request: Request) -> str:
    """Vercel's edge sets x-real-ip to the connecting client; elsewhere trust only the socket peer."""
    if HOSTED and (ip := request.headers.get("x-real-ip")):
        return ip
    return request.client.host if request.client else "unknown"


def throttle(key: str, limit: int, window: int) -> None:
    """Record an attempt, then refuse if more than `limit` happened in `window` seconds.
    Insert-then-count means concurrent requests see each other, so a burst cannot slip past
    the limit the way check-then-increment can."""
    cutoff = now() - timedelta(seconds=window)
    with SessionLocal() as db:
        db.execute(delete(Attempt).where(Attempt.key == key, Attempt.at < cutoff))
        db.add(Attempt(key=key))
        db.commit()
        n = db.scalar(select(func.count()).select_from(Attempt).where(Attempt.key == key, Attempt.at >= cutoff))
    if n > limit:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many attempts, try again in a few minutes")


def clear_attempts(key: str) -> None:
    with SessionLocal() as db:
        db.execute(delete(Attempt).where(Attempt.key == key))
        db.commit()


# Verified against when the email is unknown, so a miss costs the same scrypt time as a hit.
DUMMY_HASH = hash_password(secrets.token_urlsafe(16))

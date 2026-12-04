"""Accounts: guest users, email + password sign-in, device tokens, one-time link codes.

Design (see project_context.md):
- Every extension install / dashboard browser first gets a *guest* user and a bearer token,
  so nobody has to log in to use VeriL.
- Signing in (or registering) links that browser to a registered account; the guest's
  traces and policies move into the account.
- "View in dashboard" uses a 2-minute single-use link code instead of putting a token in a URL.
- Only SHA-256 hashes of tokens/codes are stored; passwords use scrypt (stdlib, no extra deps).
"""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
from datetime import datetime, timedelta, timezone

from sqlalchemy import select, update

from app.core.errors import AppError
from app.db.database import session_scope
from app.db.models import LinkCode, Policy, Token, Trace, User

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MIN_PASSWORD = 8
LINK_CODE_TTL = timedelta(minutes=2)
_SCRYPT = {"n": 2**14, "r": 8, "p": 1, "dklen": 32}


# ------------------------------------------------------------------ helpers
def _now() -> datetime:
    return datetime.now(timezone.utc)


def _sha(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, **_SCRYPT)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str | None) -> bool:
    try:
        _, salt_hex, digest_hex = (stored or "").split("$")
    except ValueError:
        return False
    digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt_hex), **_SCRYPT)
    return hmac.compare_digest(digest.hex(), digest_hex)


def _user_out(u: User) -> dict:
    return {
        "id": u.id,
        "kind": u.kind,
        "email": u.email,
        "role": u.role or "user",
        "suspended": bool(u.suspended),
        "daily_limit": u.daily_limit,
        "created_at": _utc(u.created_at).isoformat(),
    }


def _utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _issue_token(session, user_id: str, label: str) -> str:
    raw = "vrl_" + secrets.token_urlsafe(32)
    session.add(Token(user_id=user_id, token_hash=_sha(raw), label=label[:80]))
    return raw


def _clean_email(email: str) -> str:
    email = (email or "").strip().lower()
    if not EMAIL_RE.match(email) or len(email) > 254:
        raise AppError(code="INVALID_EMAIL", message="Enter a valid email address.", status_code=422)
    return email


def _check_password(password: str) -> None:
    if len(password or "") < MIN_PASSWORD:
        raise AppError(code="WEAK_PASSWORD", message=f"Use at least {MIN_PASSWORD} characters.", status_code=422)


def _move_data(session, from_user: str, to_user: str) -> None:
    session.execute(update(Trace).where(Trace.user_id == from_user).values(user_id=to_user))
    session.execute(update(Policy).where(Policy.user_id == from_user).values(user_id=to_user))


# ------------------------------------------------------------------- tokens
def user_for_token(raw_token: str) -> dict | None:
    if not raw_token:
        return None
    with session_scope() as s:
        tok = s.scalar(select(Token).where(Token.token_hash == _sha(raw_token), Token.revoked.is_(False)))
        if tok is None:
            return None
        user = s.get(User, tok.user_id)
        if user is None:
            return None
        tok.last_used_at = _now()
        return _user_out(user)


def revoke_token(raw_token: str) -> None:
    with session_scope() as s:
        s.execute(update(Token).where(Token.token_hash == _sha(raw_token)).values(revoked=True))


# ---------------------------------------------------------------- accounts
def create_guest(label: str = "") -> dict:
    with session_scope() as s:
        user = User(kind="guest")
        s.add(user)
        s.flush()
        token = _issue_token(s, user.id, label or "guest")
        return {"token": token, "user": _user_out(user)}


def register(email: str, password: str, current_user_id: str | None, label: str = "") -> dict:
    """Create an account. If the caller is a guest, that guest *becomes* the account (data stays)."""
    email = _clean_email(email)
    _check_password(password)
    from app.admin import settings_store

    if not settings_store.get("signups_enabled"):
        raise AppError(code="SIGNUPS_CLOSED", message="New accounts are switched off right now. You can keep using VeriL as a guest.", status_code=403)
    with session_scope() as s:
        if s.scalar(select(User).where(User.email == email)):
            raise AppError(code="EMAIL_TAKEN", message="An account with this email already exists. Sign in instead.", status_code=409)
        user = s.get(User, current_user_id) if current_user_id else None
        if user is None or user.kind != "guest":
            user = User()
            s.add(user)
        user.kind = "registered"
        user.email = email
        user.password_hash = hash_password(password)
        s.flush()
        token = _issue_token(s, user.id, label or "signed in")
        return {"token": token, "user": _user_out(user)}


def login(email: str, password: str, current_user_id: str | None, current_token: str | None, label: str = "") -> dict:
    """Sign in. A guest's checks and policies move into the account; the guest token is retired."""
    email = (email or "").strip().lower()
    with session_scope() as s:
        user = s.scalar(select(User).where(User.email == email))
        if user is None or not verify_password(password or "", user.password_hash):
            raise AppError(code="BAD_CREDENTIALS", message="Email or password is incorrect.", status_code=401)
        if current_user_id and current_user_id != user.id:
            guest = s.get(User, current_user_id)
            if guest is not None and guest.kind == "guest":
                _move_data(s, guest.id, user.id)
        if current_token:
            s.execute(update(Token).where(Token.token_hash == _sha(current_token)).values(revoked=True))
        token = _issue_token(s, user.id, label or "signed in")
        return {"token": token, "user": _user_out(user)}


# --------------------------------------------------------------- link codes
def create_link_code(user_id: str) -> dict:
    code = secrets.token_urlsafe(18)
    with session_scope() as s:
        s.add(LinkCode(code_hash=_sha(code), user_id=user_id, expires_at=_now() + LINK_CODE_TTL))
    return {"code": code, "expires_in": int(LINK_CODE_TTL.total_seconds())}


def redeem_link_code(code: str, label: str = "") -> dict:
    with session_scope() as s:
        row = s.get(LinkCode, _sha(code or ""))
        expires = row.expires_at if row else None
        if expires is not None and expires.tzinfo is None:
            expires = expires.replace(tzinfo=timezone.utc)
        if row is None or row.used or expires < _now():
            raise AppError(code="LINK_EXPIRED", message="This link has expired. Open the dashboard from the extension again.", status_code=400)
        row.used = True
        user = s.get(User, row.user_id)
        token = _issue_token(s, user.id, label or "dashboard")
        return {"token": token, "user": _user_out(user)}


# --------------------------------------------------------------- user data
def delete_user_data(user_id: str) -> dict:
    with session_scope() as s:
        traces = s.query(Trace).filter(Trace.user_id == user_id).delete()
        policies = s.query(Policy).filter(Policy.user_id == user_id).delete()
        return {"deleted_checks": traces, "deleted_policies": policies}

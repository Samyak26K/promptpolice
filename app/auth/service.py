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

from app.auth import ratelimit
from app.core.config import settings
from app.core.errors import AppError
from app.db.database import session_scope
from app.db.models import LinkCode, Policy, Token, Trace, User

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MIN_PASSWORD = 8
LINK_CODE_TTL = timedelta(minutes=2)
_SCRYPT = {"n": 2**14, "r": 8, "p": 1, "dklen": 32}
# Login brute-force protection: after 5 wrong passwords for one email (or 20 from one address) wait 15 minutes.
LOGIN_WINDOW = 15 * 60
LOGIN_FAILS_PER_EMAIL = 5
LOGIN_FAILS_PER_IP = 20
_DUMMY_HASH = None  # compared against when the email doesn't exist, so timing doesn't reveal which emails exist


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
        "name": u.name,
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


def clean_name(name: str | None, required: bool = False) -> str | None:
    name = " ".join((name or "").split())
    if not name:
        if required:
            raise AppError(code="NAME_REQUIRED", message="Enter your full name.", status_code=422)
        return None
    if len(name) > 80:
        raise AppError(code="NAME_TOO_LONG", message="Use at most 80 characters for the name.", status_code=422)
    return name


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
        last = tok.last_used_at or tok.created_at
        if user.kind == "registered" and last is not None and _utc(last) < _now() - timedelta(days=settings.token_idle_days):
            tok.revoked = True  # unused for too long: must sign in again
            return None
        tok.last_used_at = _now()
        return _user_out(user)


def revoke_token(raw_token: str) -> None:
    with session_scope() as s:
        s.execute(update(Token).where(Token.token_hash == _sha(raw_token)).values(revoked=True))


def revoke_all_tokens(user_id: str) -> dict:
    """Sign this user out on every device and browser (dashboard + extension)."""
    with session_scope() as s:
        n = s.execute(update(Token).where(Token.user_id == user_id, Token.revoked.is_(False)).values(revoked=True)).rowcount
    return {"signed_out_devices": n}


# ---------------------------------------------------------------- accounts
def create_guest(label: str = "") -> dict:
    with session_scope() as s:
        user = User(kind="guest")
        s.add(user)
        s.flush()
        token = _issue_token(s, user.id, label or "guest")
        return {"token": token, "user": _user_out(user)}


def register(email: str, password: str, current_user_id: str | None, label: str = "", name: str | None = None,
             current_token: str | None = None) -> dict:
    """Create an account. If the caller is a guest, that guest *becomes* the account (data stays)."""
    name = clean_name(name, required=True)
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
        user.name = name
        user.password_hash = hash_password(password)
        s.flush()
        if current_token:  # the guest token is replaced by the new account token
            s.execute(update(Token).where(Token.token_hash == _sha(current_token)).values(revoked=True))
        token = _issue_token(s, user.id, label or "signed in")
        return {"token": token, "user": _user_out(user)}


def login(email: str, password: str, current_user_id: str | None, current_token: str | None, label: str = "",
          ip: str = "") -> dict:
    """Sign in. A guest's checks and policies move into the account; the guest token is retired."""
    global _DUMMY_HASH
    email = (email or "").strip().lower()
    wait = "Too many wrong passwords. Wait 15 minutes and try again."
    ratelimit.check(f"login:{email}", LOGIN_FAILS_PER_EMAIL, LOGIN_WINDOW, wait)
    ratelimit.check(f"login-ip:{ip}", LOGIN_FAILS_PER_IP, LOGIN_WINDOW, wait)
    with session_scope() as s:
        user = s.scalar(select(User).where(User.email == email))
        if user is None:
            _DUMMY_HASH = _DUMMY_HASH or hash_password(secrets.token_hex(8))
            verify_password(password or "", _DUMMY_HASH)  # same work as a real check
        if user is None or not verify_password(password or "", user.password_hash):
            ratelimit.fail(f"login:{email}", LOGIN_WINDOW)
            ratelimit.fail(f"login-ip:{ip}", LOGIN_WINDOW)
            raise AppError(code="BAD_CREDENTIALS", message="Email or password is incorrect.", status_code=401)
        ratelimit.clear(f"login:{email}")
        if user.suspended:
            raise AppError(code="ACCOUNT_SUSPENDED", message="This account has been suspended by an administrator.", status_code=403)
        return _adopt(s, user, current_user_id, current_token, label)


def _adopt(s, user: User, current_user_id: str | None, current_token: str | None, label: str) -> dict:
    """Shared end of every sign-in: move a guest's data in, retire the guest token, issue a new one."""
    if current_user_id and current_user_id != user.id:
        guest = s.get(User, current_user_id)
        if guest is not None and guest.kind == "guest":
            _move_data(s, guest.id, user.id)
    if current_token:
        s.execute(update(Token).where(Token.token_hash == _sha(current_token)).values(revoked=True))
    token = _issue_token(s, user.id, label or "signed in")
    return {"token": token, "user": _user_out(user)}


def update_profile(user_id: str, name: str | None) -> dict:
    with session_scope() as s:
        user = s.get(User, user_id)
        user.name = clean_name(name, required=user.kind == "registered")
        return _user_out(user)


def change_password(user_id: str, current_token: str, current: str, new: str) -> dict:
    """Change my own password. Every other device is signed out; this one stays signed in."""
    _check_password(new)
    ratelimit.check(f"pw:{user_id}", LOGIN_FAILS_PER_EMAIL, LOGIN_WINDOW, "Too many wrong passwords. Wait 15 minutes.")
    with session_scope() as s:
        user = s.get(User, user_id)
        if user is None or user.kind != "registered":
            raise AppError(code="NOT_REGISTERED", message="Create an account first.", status_code=400)
        if user.password_hash and not verify_password(current or "", user.password_hash):
            ratelimit.fail(f"pw:{user_id}", LOGIN_WINDOW)
            raise AppError(code="BAD_CREDENTIALS", message="Your current password is incorrect.", status_code=401)
        user.password_hash = hash_password(new)
        n = s.execute(
            update(Token).where(Token.user_id == user_id, Token.token_hash != _sha(current_token), Token.revoked.is_(False))
            .values(revoked=True)
        ).rowcount
        return {"changed": True, "signed_out_devices": n}


# ------------------------------------------------------------ Google sign-in
GOOGLE_ISSUERS = {"accounts.google.com", "https://accounts.google.com"}


def verify_google_credential(credential: str) -> dict:
    """Check a Google ID token with Google's tokeninfo endpoint (signature, expiry) and our client ID."""
    import httpx

    if not settings.google_client_id:
        raise AppError(code="GOOGLE_OFF", message="Google sign-in isn't set up on this server.", status_code=503)
    try:
        r = httpx.get("https://oauth2.googleapis.com/tokeninfo", params={"id_token": credential}, timeout=10)
    except httpx.HTTPError:
        raise AppError(code="GOOGLE_UNREACHABLE", message="Couldn't reach Google. Try again.", status_code=502)
    info = r.json() if r.status_code == 200 else {}
    if (
        not info
        or info.get("aud") != settings.google_client_id
        or info.get("iss") not in GOOGLE_ISSUERS
        or str(info.get("email_verified")).lower() != "true"
        or not info.get("email")
    ):
        raise AppError(code="GOOGLE_INVALID", message="Google sign-in failed. Try again.", status_code=401)
    return info


def google_login(credential: str, current_user_id: str | None, current_token: str | None, label: str = "",
                 info: dict | None = None) -> dict:
    """Sign in (or sign up) with Google. Matches by Google ID, then by verified email."""
    info = info or verify_google_credential(credential)
    email = info["email"].strip().lower()
    with session_scope() as s:
        user = s.scalar(select(User).where(User.google_sub == info["sub"])) or s.scalar(select(User).where(User.email == email))
        if user is None:
            from app.admin import settings_store

            if not settings_store.get("signups_enabled"):
                raise AppError(code="SIGNUPS_CLOSED", message="New accounts are switched off right now.", status_code=403)
            guest = s.get(User, current_user_id) if current_user_id else None
            user = guest if guest is not None and guest.kind == "guest" else User()
            if user.id is None:
                s.add(user)
            user.kind = "registered"
            user.email = email
        if user.suspended:
            raise AppError(code="ACCOUNT_SUSPENDED", message="This account has been suspended by an administrator.", status_code=403)
        user.google_sub = info["sub"]
        if not user.name and info.get("name"):
            user.name = clean_name(info["name"])
        s.flush()
        return _adopt(s, user, current_user_id, current_token, label or "Google")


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

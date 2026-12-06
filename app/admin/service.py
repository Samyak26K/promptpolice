"""Admin operations. Every change is written to the audit log by `audit()`.

Permissions (enforced in app/api/v1/routes/admin.py):
  admin       - overview, users (view, suspend, sign out devices, daily limit), all checks,
                global policies, audit log, system status
  superadmin  - everything above + change roles, delete users, service settings
Nobody can act on themselves for suspend / role / delete, and the last super admin can't be demoted.
"""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import delete, func, or_, select, update

from app.auth import limits
from app.core.errors import AppError
from app.db.database import session_scope
from app.db.models import AuditLog, Policy, Token, Trace, User
from app.db.repository import _policy, _summary, get_trace_any

ROLES = ("user", "admin", "superadmin")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _iso(dt: datetime | None) -> str | None:
    dt = _utc(dt)
    return dt.isoformat() if dt else None


def not_found(what: str = "User") -> AppError:
    return AppError(code="NOT_FOUND", message=f"{what} not found.", status_code=404)


# ------------------------------------------------------------------ audit
def audit(actor, event: str, target_type: str = "", target_id: str = "", **details: Any) -> None:
    with session_scope() as s:
        s.add(
            AuditLog(
                actor_id=getattr(actor, "id", None),
                actor_email=getattr(actor, "email", None) or "",
                action=event,
                target_type=target_type,
                target_id=str(target_id or ""),
                details={k: v for k, v in details.items() if v is not None},
            )
        )


def list_audit(limit: int = 100, offset: int = 0, action: str = "") -> dict:
    with session_scope() as s:
        stmt = select(AuditLog)
        if action:
            stmt = stmt.where(AuditLog.action == action)
        total = s.scalar(select(func.count()).select_from(stmt.subquery()))
        rows = s.scalars(stmt.order_by(AuditLog.at.desc()).offset(offset).limit(limit)).all()
        return {
            "total": total,
            "items": [
                {
                    "id": r.id, "at": _iso(r.at), "actor_email": r.actor_email or "(system)", "actor_id": r.actor_id,
                    "action": r.action, "target_type": r.target_type, "target_id": r.target_id, "details": r.details or {},
                }
                for r in rows
            ],
        }


# --------------------------------------------------------------- overview
def overview(days: int = 7) -> dict:
    now = _now()
    since = now - timedelta(days=days)
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    with session_scope() as s:
        users_total = s.scalar(select(func.count(User.id)))
        registered = s.scalar(select(func.count(User.id)).where(User.kind == "registered"))
        suspended = s.scalar(select(func.count(User.id)).where(User.suspended.is_(True)))
        admins = s.scalar(select(func.count(User.id)).where(User.role.in_(("admin", "superadmin"))))
        new_users = s.scalar(select(func.count(User.id)).where(User.created_at >= since))
        active = s.scalar(
            select(func.count(func.distinct(Token.user_id))).where(Token.last_used_at >= since, Token.revoked.is_(False))
        )
        checks_today = s.scalar(select(func.count(Trace.id)).where(Trace.created_at >= day_start))
        rows = s.execute(
            select(Trace.created_at, Trace.risk_level, Trace.score, Trace.source, Trace.platform,
                   Trace.llm_provider, Trace.llm_model, Trace.degraded, Trace.latency_ms)
            .where(Trace.created_at >= since)
        ).all()

    daily: dict[str, dict] = {}
    for i in range(days):
        d = (now - timedelta(days=days - 1 - i)).date().isoformat()
        daily[d] = {"date": d, "checks": 0, "high_risk": 0}
    risk = Counter()
    source = Counter()
    platform = Counter()
    provider = Counter()
    degraded = 0
    scores, lat = [], []
    for created, r, score, src, plat, prov, _model, deg, ms in rows:
        d = _utc(created).date().isoformat()
        if d in daily:
            daily[d]["checks"] += 1
            daily[d]["high_risk"] += r == "high"
        risk[r] += 1
        source[src] += 1
        if plat:
            platform[plat] += 1
        provider[prov or "unknown"] += 1
        degraded += bool(deg)
        scores.append(score)
        lat.append(ms or 0)
    n = len(rows)
    return {
        "days": days,
        "users": {"total": users_total, "registered": registered, "guests": users_total - registered,
                  "suspended": suspended, "admins": admins, f"new_{days}d": new_users, f"active_{days}d": active},
        "checks": {"today": checks_today, "period": n, "high_risk_share": round(risk["high"] / n, 3) if n else 0.0,
                   "avg_score": round(sum(scores) / n, 1) if n else None,
                   "avg_latency_ms": int(sum(lat) / n) if n else None,
                   "degraded_share": round(degraded / n, 3) if n else 0.0},
        "risk": {k: risk.get(k, 0) for k in ("low", "medium", "high")},
        "by_source": dict(source),
        "by_platform": dict(platform.most_common()),
        "by_provider": dict(provider.most_common()),
        "daily": list(daily.values()),
    }


# ------------------------------------------------------------------ users
def _user_row(u: User, checks: int, last_seen: datetime | None, devices: int) -> dict:
    return {
        "id": u.id, "email": u.email, "name": u.name, "kind": u.kind, "role": u.role or "user", "suspended": bool(u.suspended),
        "daily_limit": u.daily_limit, "created_at": _iso(u.created_at), "last_seen": _iso(last_seen),
        "checks": checks, "devices": devices,
    }


def list_users(q: str = "", kind: str = "", role: str = "", status: str = "", limit: int = 50, offset: int = 0) -> dict:
    with session_scope() as s:
        checks = select(Trace.user_id, func.count(Trace.id).label("n")).group_by(Trace.user_id).subquery()
        seen = select(Token.user_id, func.max(Token.last_used_at).label("seen")).group_by(Token.user_id).subquery()
        stmt = (
            select(User, func.coalesce(checks.c.n, 0), seen.c.seen)
            .outerjoin(checks, checks.c.user_id == User.id)
            .outerjoin(seen, seen.c.user_id == User.id)
        )
        if q:
            stmt = stmt.where(or_(User.email.ilike(f"%{q.strip()}%"), User.name.ilike(f"%{q.strip()}%"),
                                  User.id.like(f"{q.strip()}%")))
        if kind in ("guest", "registered"):
            stmt = stmt.where(User.kind == kind)
        if role in ROLES:
            stmt = stmt.where(User.role == role)
        if status == "suspended":
            stmt = stmt.where(User.suspended.is_(True))
        elif status == "active":
            stmt = stmt.where(User.suspended.is_(False))
        total = s.scalar(select(func.count()).select_from(stmt.subquery()))
        rows = s.execute(
            stmt.order_by(func.coalesce(seen.c.seen, User.created_at).desc()).offset(offset).limit(limit)
        ).all()
        ids = [u.id for u, _, _ in rows]
        devices = dict(
            s.execute(
                select(Token.user_id, func.count(Token.id)).where(Token.user_id.in_(ids), Token.revoked.is_(False))
                .group_by(Token.user_id)
            ).all()
        ) if ids else {}
        return {"total": total, "items": [_user_row(u, n, seen_at, devices.get(u.id, 0)) for u, n, seen_at in rows]}


def _private_to(actor, owner_role: str | None) -> bool:
    """Admins can't read the checks and policies of other admins or the super admin; only the super admin can."""
    return actor is not None and not actor.is_superadmin and (owner_role or "user") != "user"


def user_detail(user_id: str, actor=None) -> dict:
    with session_scope() as s:
        u = s.get(User, user_id)
        if u is None:
            raise not_found()
        hidden = _private_to(actor, u.role) and actor.id != user_id
        tokens = s.scalars(select(Token).where(Token.user_id == user_id).order_by(Token.created_at.desc())).all()
        n_checks = s.scalar(select(func.count(Trace.id)).where(Trace.user_id == user_id))
        recent = s.scalars(select(Trace).where(Trace.user_id == user_id).order_by(Trace.created_at.desc()).limit(10)).all()
        policies = s.scalars(select(Policy).where(Policy.user_id == user_id, Policy.is_global.is_(False))).all()
        last_seen = max((t.last_used_at for t in tokens if t.last_used_at), default=None, key=lambda d: _utc(d))
        row = _user_row(u, n_checks, last_seen, sum(not t.revoked for t in tokens))
        row.update(
            {
                "used_today": limits.used_today(user_id),
                "devices_list": [
                    {"id": t.id, "label": t.label or "device", "created_at": _iso(t.created_at),
                     "last_used_at": _iso(t.last_used_at), "revoked": t.revoked}
                    for t in tokens
                ],
                "recent_checks": [] if hidden else [_summary(t) for t in recent],
                "policies": [] if hidden else [_policy(p) for p in policies],
                "private": hidden,
            }
        )
        return row


def _target(s, user_id: str) -> User:
    u = s.get(User, user_id)
    if u is None:
        raise not_found()
    return u


def _not_self(actor, user_id: str, what: str) -> None:
    if actor.id == user_id:
        raise AppError(code="NOT_ON_YOURSELF", message=f"You can't {what} your own account.", status_code=400)


def _guard_rank(actor, target: User) -> None:
    """Admins can't act on admins or the super admin; only the super admin can."""
    if (target.role or "user") != "user" and not actor.is_superadmin:
        raise AppError(code="FORBIDDEN", message="Only the super admin can change another admin's account.", status_code=403)


def set_suspended(actor, user_id: str, suspended: bool, reason: str = "") -> dict:
    _not_self(actor, user_id, "suspend")
    with session_scope() as s:
        u = _target(s, user_id)
        _guard_rank(actor, u)
        u.suspended = suspended
        if suspended:  # sign them out everywhere too
            s.execute(update(Token).where(Token.user_id == user_id).values(revoked=True))
    audit(actor, "user.suspend" if suspended else "user.unsuspend", "user", user_id, reason=reason or None)
    return user_detail(user_id, actor)


def revoke_devices(actor, user_id: str) -> dict:
    with session_scope() as s:
        u = _target(s, user_id)
        _guard_rank(actor, u)
        n = s.execute(update(Token).where(Token.user_id == user_id, Token.revoked.is_(False)).values(revoked=True)).rowcount
    audit(actor, "user.sign_out_all", "user", user_id, devices=n)
    return user_detail(user_id, actor)


def set_daily_limit(actor, user_id: str, limit: int | None) -> dict:
    if limit is not None and limit < -1:
        raise AppError(code="BAD_LIMIT", message="Use a number of checks per day, -1 for no limit, or empty for the default.", status_code=422)
    with session_scope() as s:
        u = _target(s, user_id)
        _guard_rank(actor, u)
        before = u.daily_limit
        u.daily_limit = limit
    audit(actor, "user.daily_limit", "user", user_id, before=before, after=limit)
    return user_detail(user_id, actor)


def set_role(actor, user_id: str, role: str) -> dict:
    if role not in ROLES:
        raise AppError(code="BAD_ROLE", message="Role must be user, admin or superadmin.", status_code=422)
    _not_self(actor, user_id, "change the role of")
    with session_scope() as s:
        u = _target(s, user_id)
        if role != "user" and u.kind != "registered":
            raise AppError(code="GUEST_ROLE", message="Only registered accounts (with an email) can be admins.", status_code=422)
        before = u.role or "user"
        if before == "superadmin" and role != "superadmin":
            others = s.scalar(select(func.count(User.id)).where(User.role == "superadmin", User.id != user_id))
            if not others:
                raise AppError(code="LAST_SUPERADMIN", message="There must always be at least one super admin.", status_code=400)
        u.role = role
    audit(actor, "user.role", "user", user_id, before=before, after=role)
    return user_detail(user_id, actor)


def delete_user(actor, user_id: str) -> dict:
    _not_self(actor, user_id, "delete")
    with session_scope() as s:
        u = _target(s, user_id)
        if u.role == "superadmin":
            raise AppError(code="FORBIDDEN", message="Demote the super admin before deleting the account.", status_code=400)
        email = u.email
        n_checks = s.scalar(select(func.count(Trace.id)).where(Trace.user_id == user_id))
        s.execute(delete(Trace).where(Trace.user_id == user_id))
        s.execute(delete(Policy).where(Policy.user_id == user_id))
        s.delete(u)
    audit(actor, "user.delete", "user", user_id, email=email, deleted_checks=n_checks)
    return {"deleted": True, "deleted_checks": n_checks}


def purge_inactive_guests(actor, days: int = 30) -> dict:
    """Delete guest users with no checks whose devices haven't been used for `days` days."""
    cutoff = _now() - timedelta(days=days)
    with session_scope() as s:
        has_checks = select(Trace.user_id).distinct()
        recent = select(Token.user_id).where(or_(Token.last_used_at >= cutoff, Token.created_at >= cutoff)).distinct()
        ids = s.scalars(
            select(User.id).where(User.kind == "guest", User.id.not_in(has_checks), User.id.not_in(recent),
                                  User.role == "user")
        ).all()
        if ids:
            s.execute(delete(Policy).where(Policy.user_id.in_(ids)))
            s.execute(delete(User).where(User.id.in_(ids)))
    audit(actor, "guests.cleanup", "users", "", removed=len(ids), older_than_days=days)
    return {"removed": len(ids)}


# ----------------------------------------------------------------- checks
def list_checks(q: str = "", risk: str = "", source: str = "", platform: str = "", user_id: str = "",
                limit: int = 50, offset: int = 0, actor=None) -> dict:
    with session_scope() as s:
        stmt = select(Trace, User.email, User.name).outerjoin(User, User.id == Trace.user_id)
        if actor is not None and not actor.is_superadmin:  # other admins' checks stay private
            stmt = stmt.where(or_(User.role.is_(None), User.role == "user", User.id == actor.id))
        if q:
            like = f"%{q.strip()}%"
            stmt = stmt.where(or_(Trace.prompt.ilike(like), Trace.response.ilike(like)))
        if risk in ("low", "medium", "high"):
            stmt = stmt.where(Trace.risk_level == risk)
        if source:
            stmt = stmt.where(Trace.source == source)
        if platform:
            stmt = stmt.where(Trace.platform == platform)
        if user_id:
            stmt = stmt.where(Trace.user_id == user_id)
        total = s.scalar(select(func.count()).select_from(stmt.subquery()))
        rows = s.execute(stmt.order_by(Trace.created_at.desc()).offset(offset).limit(limit)).all()
        items = []
        for t, email, name in rows:
            item = _summary(t)
            item["user_id"] = t.user_id
            item["user_email"] = email
            item["user_name"] = name
            items.append(item)
        return {"total": total, "items": items}


def get_check(trace_id: str, actor=None) -> dict:
    t = get_trace_any(trace_id)
    if t is None:
        raise not_found("Check")
    if actor is not None and not actor.is_superadmin and t.get("user_id") and t["user_id"] != actor.id:
        with session_scope() as s:
            owner = s.get(User, t["user_id"])
            if owner is not None and _private_to(actor, owner.role):
                raise not_found("Check")
    return t


def delete_check(actor, trace_id: str) -> None:
    with session_scope() as s:
        t = s.get(Trace, trace_id)
        if t is None:
            raise not_found("Check")
        owner = t.user_id
        owner_user = s.get(User, owner) if owner else None
        if owner_user is not None and owner != actor.id and _private_to(actor, owner_user.role):
            raise not_found("Check")
        s.delete(t)
    audit(actor, "check.delete", "check", trace_id, owner=owner)


# --------------------------------------------------------- global policies
def list_global_policies() -> list[dict]:
    with session_scope() as s:
        return [_policy(p) for p in s.scalars(select(Policy).where(Policy.is_global.is_(True)).order_by(Policy.created_at)).all()]


def create_global_policy(actor, data: dict) -> dict:
    with session_scope() as s:
        p = Policy(user_id=None, is_global=True, **data)
        s.add(p)
        s.flush()
        out = _policy(p)
    audit(actor, "policy.create", "policy", out["id"], name=out["name"], action=out["action"])
    return out


def update_global_policy(actor, policy_id: str, data: dict) -> dict:
    with session_scope() as s:
        p = s.get(Policy, policy_id)
        if p is None or not p.is_global:
            raise not_found("Policy")
        for k, v in data.items():
            setattr(p, k, v)
        s.flush()
        out = _policy(p)
    audit(actor, "policy.update", "policy", policy_id, changes=list(data))
    return out


def delete_global_policy(actor, policy_id: str) -> None:
    with session_scope() as s:
        p = s.get(Policy, policy_id)
        if p is None or not p.is_global:
            raise not_found("Policy")
        name = p.name
        s.delete(p)
    audit(actor, "policy.delete", "policy", policy_id, name=name)


# -------------------------------------------------------------- retention
def purge_old_checks(days: int) -> int:
    """Delete checks older than `days` (0 = keep forever). Run at startup and when the setting changes."""
    if not days or days <= 0:
        return 0
    with session_scope() as s:
        return s.execute(delete(Trace).where(Trace.created_at < _now() - timedelta(days=days))).rowcount or 0


# --------------------------------------------------------- create superadmin
def make_superadmin(email: str, password: str | None) -> tuple[str, bool]:
    """Promote an existing account, or create one with `password`. Returns (user_id, created)."""
    from app.auth.service import _check_password, _clean_email, hash_password

    email = _clean_email(email)
    with session_scope() as s:
        u = s.scalar(select(User).where(User.email == email))
        created = u is None
        if created:
            if not password:
                raise AppError(code="PASSWORD_REQUIRED", message="No account with that email yet: give a password to create it.", status_code=422)
            _check_password(password)
            u = User(kind="registered", email=email, password_hash=hash_password(password))
            s.add(u)
        u.role = "superadmin"
        u.suspended = False
        s.flush()
        uid = u.id
    audit(None, "user.role", "user", uid, after="superadmin", via="command line")
    return uid, created


# ------------------------------------------------------ account management (super admin)
def create_account(actor, email: str, password: str, role: str = "user", name: str | None = None) -> dict:
    """Create a registered account directly (e.g. a new admin)."""
    from app.auth.service import _check_password, _clean_email, clean_name, hash_password

    name = clean_name(name, required=True)
    if role not in ROLES:
        raise AppError(code="BAD_ROLE", message="Role must be user, admin or superadmin.", status_code=422)
    email = _clean_email(email)
    _check_password(password)
    with session_scope() as s:
        if s.scalar(select(User).where(User.email == email)) is not None:
            raise AppError(code="EMAIL_TAKEN", message="An account with this email already exists.", status_code=409)
        u = User(kind="registered", email=email, name=name, password_hash=hash_password(password), role=role)
        s.add(u)
        s.flush()
        uid = u.id
    audit(actor, "user.create", "user", uid, email=email, role=role)
    return user_detail(uid, actor)


def update_account(actor, user_id: str, email: str | None = None, password: str | None = None,
                   name: str | None = None) -> dict:
    """Change a user's name, email and/or password. A new password signs them out everywhere."""
    from app.auth.service import _check_password, _clean_email, clean_name, hash_password

    changes: dict = {}
    with session_scope() as s:
        u = _target(s, user_id)
        if name is not None:
            name = clean_name(name)
            if name != u.name:
                changes["name"] = {"before": u.name, "after": name}
                u.name = name
        if email is not None:
            email = _clean_email(email)
            if email != u.email:
                if s.scalar(select(User).where(User.email == email, User.id != user_id)) is not None:
                    raise AppError(code="EMAIL_TAKEN", message="An account with this email already exists.", status_code=409)
                changes["email"] = {"before": u.email, "after": email}
                u.email = email
                u.kind = "registered"
        if password:
            if actor.id == user_id:
                raise AppError(code="NOT_ON_YOURSELF", message="Change your own password from Settings.", status_code=400)
            _check_password(password)
            if not u.email:
                raise AppError(code="NO_EMAIL", message="Give the account an email before setting a password.", status_code=422)
            u.password_hash = hash_password(password)
            u.kind = "registered"
            n = s.execute(update(Token).where(Token.user_id == user_id, Token.revoked.is_(False)).values(revoked=True)).rowcount
            changes["password"] = {"reset": True, "signed_out_devices": n}
        if not changes:
            raise AppError(code="NO_CHANGES", message="Nothing to change.", status_code=422)
    audit(actor, "user.update", "user", user_id, **changes)
    return user_detail(user_id, actor)

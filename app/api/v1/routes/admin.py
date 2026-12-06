"""Admin panel API. Every route needs an admin or super admin token; see app/admin/service.py for the rules.

GET    /admin/overview                      admin
GET    /admin/users                         admin    ?q&kind&role&status&limit&offset
GET    /admin/users/{id}                    admin
POST   /admin/users/{id}/suspend            admin    {suspended, reason}
POST   /admin/users/{id}/sign-out           admin    revoke all devices
PATCH  /admin/users/{id}/limit              admin    {daily_limit: int | -1 | null}
PATCH  /admin/users/{id}/role               super    {role}
DELETE /admin/users/{id}                    super    user + all their data
POST   /admin/users                         super    {email, password, role}  create account
PATCH  /admin/users/{id}                    super    {email?, password?}  edit / reset password
POST   /admin/users/cleanup-guests          super    {older_than_days}
GET    /admin/checks                        admin    ?q&risk&source&platform&user_id&limit&offset
GET    /admin/checks/{id}                   admin
DELETE /admin/checks/{id}                   admin
GET/POST /admin/policies, PATCH/DELETE /admin/policies/{id}   admin   global policies
GET    /admin/settings                      admin (read)   PUT super
GET    /admin/audit                         admin
GET    /admin/system                        admin
"""

from __future__ import annotations

import asyncio

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app.admin import service, settings_store
from app.auth.deps import CurrentUser, require_admin, require_superadmin
from app.core.config import settings
from app.core.errors import AppError
from app.models.api import PolicyDefinition, PolicyUpdate

router = APIRouter(prefix="/admin")


class SuspendIn(BaseModel):
    suspended: bool
    reason: str = Field(default="", max_length=300)


class LimitIn(BaseModel):
    daily_limit: int | None = None


class RoleIn(BaseModel):
    role: str


class AccountIn(BaseModel):
    name: str = Field(default="", max_length=120)
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)
    role: str = "user"


class AccountUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    email: str | None = Field(default=None, max_length=254)
    password: str | None = Field(default=None, max_length=200)


class CleanupIn(BaseModel):
    older_than_days: int = Field(default=30, ge=1, le=3650)


class SettingsIn(BaseModel):
    signups_enabled: bool | None = None
    default_daily_limit: int | None = Field(default=None, ge=-1, le=100000)
    reset_daily_limit: bool = False                # true = go back to the .env default
    retention_days: int | None = Field(default=None, ge=0, le=3650)
    store_checks: bool | None = None


def run(fn, *args, **kwargs):
    return asyncio.to_thread(fn, *args, **kwargs)


# ------------------------------------------------------------- overview
@router.get("/overview")
async def overview(days: int = Query(7, ge=1, le=90), _: CurrentUser = Depends(require_admin)):
    return await run(service.overview, days)


# ---------------------------------------------------------------- users
@router.get("/users")
async def users(
    q: str = "", kind: str = "", role: str = "", status: str = "",
    limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0),
    _: CurrentUser = Depends(require_admin),
):
    return await run(service.list_users, q, kind, role, status, limit, offset)


@router.post("/users", status_code=201)
async def create_account(body: AccountIn, me: CurrentUser = Depends(require_superadmin)):
    return await run(service.create_account, me, body.email, body.password, body.role, body.name)


@router.post("/users/cleanup-guests")
async def cleanup_guests(body: CleanupIn, me: CurrentUser = Depends(require_superadmin)):
    return await run(service.purge_inactive_guests, me, body.older_than_days)


@router.get("/users/{user_id}")
async def user(user_id: str, me: CurrentUser = Depends(require_admin)):
    return await run(service.user_detail, user_id, me)


@router.patch("/users/{user_id}")
async def update_account(user_id: str, body: AccountUpdate, me: CurrentUser = Depends(require_superadmin)):
    return await run(service.update_account, me, user_id, body.email, body.password, body.name)


@router.post("/users/{user_id}/suspend")
async def suspend(user_id: str, body: SuspendIn, me: CurrentUser = Depends(require_admin)):
    return await run(service.set_suspended, me, user_id, body.suspended, body.reason)


@router.post("/users/{user_id}/sign-out")
async def sign_out_everywhere(user_id: str, me: CurrentUser = Depends(require_admin)):
    return await run(service.revoke_devices, me, user_id)


@router.patch("/users/{user_id}/limit")
async def set_limit(user_id: str, body: LimitIn, me: CurrentUser = Depends(require_admin)):
    return await run(service.set_daily_limit, me, user_id, body.daily_limit)


@router.patch("/users/{user_id}/role")
async def set_role(user_id: str, body: RoleIn, me: CurrentUser = Depends(require_superadmin)):
    return await run(service.set_role, me, user_id, body.role)


@router.delete("/users/{user_id}")
async def delete_user(user_id: str, me: CurrentUser = Depends(require_superadmin)):
    return await run(service.delete_user, me, user_id)


# --------------------------------------------------------------- checks
@router.get("/checks")
async def checks(
    q: str = "", risk: str = "", source: str = "", platform: str = "", user_id: str = "",
    limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0),
    me: CurrentUser = Depends(require_admin),
):
    return await run(service.list_checks, q, risk, source, platform, user_id, limit, offset, me)


@router.get("/checks/{trace_id}")
async def check(trace_id: str, me: CurrentUser = Depends(require_admin)):
    return await run(service.get_check, trace_id, me)


@router.delete("/checks/{trace_id}", status_code=204)
async def delete_check(trace_id: str, me: CurrentUser = Depends(require_admin)):
    await run(service.delete_check, me, trace_id)


# ------------------------------------------------------ global policies
@router.get("/policies")
async def global_policies(_: CurrentUser = Depends(require_admin)):
    return await run(service.list_global_policies)


@router.post("/policies", status_code=201)
async def create_global_policy(body: PolicyDefinition, me: CurrentUser = Depends(require_admin)):
    return await run(service.create_global_policy, me, body.model_dump())


@router.patch("/policies/{policy_id}")
async def update_global_policy(policy_id: str, body: PolicyUpdate, me: CurrentUser = Depends(require_admin)):
    return await run(service.update_global_policy, me, policy_id, body.model_dump(exclude_unset=True))


@router.delete("/policies/{policy_id}", status_code=204)
async def delete_global_policy(policy_id: str, me: CurrentUser = Depends(require_admin)):
    await run(service.delete_global_policy, me, policy_id)


# -------------------------------------------------------------- settings
@router.get("/settings")
async def get_settings(_: CurrentUser = Depends(require_admin)):
    return await run(settings_store.all_settings)


@router.put("/settings")
async def put_settings(body: SettingsIn, me: CurrentUser = Depends(require_superadmin)):
    changes = body.model_dump(exclude_unset=True, exclude={"reset_daily_limit"})
    changes = {k: v for k, v in changes.items() if v is not None}
    if body.reset_daily_limit:
        changes["default_daily_limit"] = None
    if not changes:
        raise AppError(code="NO_CHANGES", message="Nothing to change.", status_code=422)
    before = await run(settings_store.all_settings)
    after = await run(settings_store.update, changes)
    removed = 0
    if changes.get("retention_days"):
        removed = await run(service.purge_old_checks, changes["retention_days"])
    await run(service.audit, me, "settings.update", "settings", "",
              changes={k: {"before": before.get(k), "after": v} for k, v in changes.items()},
              removed_old_checks=removed or None)
    return after


# ----------------------------------------------------------------- audit
@router.get("/audit")
async def audit_log(action: str = "", limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0),
                    _: CurrentUser = Depends(require_admin)):
    return await run(service.list_audit, limit, offset, action)


# ---------------------------------------------------------------- system
@router.get("/system")
async def system(_: CurrentUser = Depends(require_admin)):
    from app.main import health_check  # imported here: app.main imports this router

    db_url = settings.database_url or "sqlite:///./veril.db"
    return {
        "health": await health_check(),
        "database": "PostgreSQL" if db_url.startswith(("postgres", "postgresql")) else "SQLite (local file)",
        "llm_backup": settings.llm_backup_provider or None,
        "daily_limit_default": settings_store.default_daily_limit(),
    }

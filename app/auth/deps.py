"""FastAPI dependencies: read the bearer token and resolve the user."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass

from fastapi import Request

from app.auth import service
from app.core.errors import AppError


ROLE_RANK = {"user": 0, "admin": 1, "superadmin": 2}


@dataclass
class CurrentUser:
    id: str
    kind: str
    email: str | None
    token: str
    name: str | None = None
    role: str = "user"
    suspended: bool = False
    daily_limit: int | None = None

    @property
    def is_admin(self) -> bool:
        return ROLE_RANK.get(self.role, 0) >= 1

    @property
    def is_superadmin(self) -> bool:
        return self.role == "superadmin"


def _bearer(request: Request) -> str:
    header = request.headers.get("authorization", "")
    scheme, _, value = header.partition(" ")
    return value.strip() if scheme.lower() == "bearer" else ""


async def optional_user(request: Request) -> CurrentUser | None:
    token = _bearer(request)
    if not token:
        return None
    user = await asyncio.to_thread(service.user_for_token, token)
    if user is None:
        return None
    return CurrentUser(
        id=user["id"], kind=user["kind"], email=user["email"], token=token, name=user.get("name"),
        role=user.get("role") or "user", suspended=bool(user.get("suspended")), daily_limit=user.get("daily_limit"),
    )


async def current_user(request: Request) -> CurrentUser:
    user = await optional_user(request)
    if user is None:
        raise AppError(
            code="AUTH_REQUIRED",
            message="Missing or expired sign-in. The app gets a guest token automatically; reload to get a new one.",
            status_code=401,
        )
    if user.suspended:
        raise AppError(
            code="ACCOUNT_SUSPENDED",
            message="This account has been suspended by an administrator. Contact the VeriL team if you think this is a mistake.",
            status_code=403,
        )
    return user


async def require_admin(request: Request) -> CurrentUser:
    user = await current_user(request)
    if not user.is_admin:
        raise AppError(code="FORBIDDEN", message="Admins only.", status_code=403)
    return user


async def require_superadmin(request: Request) -> CurrentUser:
    user = await current_user(request)
    if not user.is_superadmin:
        raise AppError(code="FORBIDDEN", message="Only the super admin can do this.", status_code=403)
    return user

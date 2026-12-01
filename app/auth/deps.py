"""FastAPI dependencies: read the bearer token and resolve the user."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass

from fastapi import Request

from app.auth import service
from app.core.errors import AppError


@dataclass
class CurrentUser:
    id: str
    kind: str
    email: str | None
    token: str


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
    return CurrentUser(id=user["id"], kind=user["kind"], email=user["email"], token=token)


async def current_user(request: Request) -> CurrentUser:
    user = await optional_user(request)
    if user is None:
        raise AppError(
            code="AUTH_REQUIRED",
            message="Missing or expired sign-in. The app gets a guest token automatically; reload to get a new one.",
            status_code=401,
        )
    return user

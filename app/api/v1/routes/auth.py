"""Account endpoints.

POST /auth/guest              -> new guest user + token (first run of extension / dashboard)
POST /auth/register           -> create account (a calling guest becomes the account, data kept)
POST /auth/login              -> sign in (a calling guest's data moves into the account)
POST /auth/google             -> sign in / sign up with a Google ID token
GET  /auth/providers          -> which sign-in methods are on (Google client ID is public)
PATCH /auth/me                -> change my name
POST /auth/password           -> change my password (signs out my other devices)
POST /auth/logout             -> revoke this token
GET  /auth/me                 -> who am I
POST /auth/link-code          -> one-time code for "View in dashboard"
POST /auth/link-code/redeem   -> exchange code for a dashboard token (same user)
DELETE /me/data               -> delete all my checks and policies
"""

import asyncio

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.auth import ratelimit, service
from app.core.config import settings
from app.auth.deps import CurrentUser, current_user, optional_user

router = APIRouter()


class GuestIn(BaseModel):
    label: str = Field(default="", max_length=80)


class CredentialsIn(BaseModel):
    email: str = Field(..., max_length=254)
    password: str = Field(..., max_length=200)
    label: str = Field(default="", max_length=80)


class RegisterIn(CredentialsIn):
    name: str = Field(default="", max_length=120)


class GoogleIn(BaseModel):
    credential: str = Field(..., min_length=20, max_length=4096)
    label: str = Field(default="", max_length=80)


class ProfileIn(BaseModel):
    name: str = Field(default="", max_length=120)


class PasswordIn(BaseModel):
    current_password: str = Field(default="", max_length=200)
    new_password: str = Field(..., max_length=200)


def client_ip(request: Request) -> str:
    # Behind Render/Vercel the real address is the first X-Forwarded-For entry.
    fwd = request.headers.get("x-forwarded-for", "")
    return fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "")


class RedeemIn(BaseModel):
    code: str = Field(..., min_length=8, max_length=100)
    label: str = Field(default="", max_length=80)


@router.post("/auth/guest", status_code=201)
async def guest(request: Request, payload: GuestIn | None = None):
    # Each guest gets its own daily limit, so cap how fast one address can make new guests.
    ratelimit.hit(f"guest:{client_ip(request)}", 30, 3600, "Too many new sessions from this network. Try again later.")
    return await asyncio.to_thread(service.create_guest, payload.label if payload else "")


@router.post("/auth/register", status_code=201)
async def register(payload: RegisterIn, request: Request, user: CurrentUser | None = Depends(optional_user)):
    ratelimit.hit(f"register:{client_ip(request)}", 10, 3600, "Too many accounts created from this network. Try again later.")
    return await asyncio.to_thread(
        service.register, payload.email, payload.password, user.id if user else None, payload.label, payload.name,
        user.token if user else None,
    )


@router.post("/auth/login")
async def login(payload: CredentialsIn, request: Request, user: CurrentUser | None = Depends(optional_user)):
    return await asyncio.to_thread(
        service.login, payload.email, payload.password, user.id if user else None, user.token if user else None,
        payload.label, client_ip(request),
    )


@router.get("/auth/providers")
async def providers():
    return {"password": True, "google_client_id": settings.google_client_id or None}


@router.post("/auth/google")
async def google(payload: GoogleIn, request: Request, user: CurrentUser | None = Depends(optional_user)):
    ratelimit.hit(f"google:{client_ip(request)}", 30, 900)
    return await asyncio.to_thread(
        service.google_login, payload.credential, user.id if user else None, user.token if user else None, payload.label
    )


@router.patch("/auth/me")
async def update_me(payload: ProfileIn, user: CurrentUser = Depends(current_user)):
    return await asyncio.to_thread(service.update_profile, user.id, payload.name)


@router.post("/auth/password")
async def change_password(payload: PasswordIn, user: CurrentUser = Depends(current_user)):
    return await asyncio.to_thread(service.change_password, user.id, user.token, payload.current_password, payload.new_password)


@router.post("/auth/logout", status_code=204)
async def logout(user: CurrentUser = Depends(current_user)):
    await asyncio.to_thread(service.revoke_token, user.token)


@router.post("/auth/logout-all")
async def logout_all(user: CurrentUser = Depends(current_user)):
    return await asyncio.to_thread(service.revoke_all_tokens, user.id)


@router.get("/auth/me")
async def me(user: CurrentUser = Depends(current_user)):
    return {"id": user.id, "kind": user.kind, "email": user.email, "name": user.name, "role": user.role,
            "daily_limit": user.daily_limit}


@router.post("/auth/link-code", status_code=201)
async def link_code(user: CurrentUser = Depends(current_user)):
    return await asyncio.to_thread(service.create_link_code, user.id)


@router.post("/auth/link-code/redeem")
async def redeem(payload: RedeemIn, request: Request):
    ratelimit.hit(f"redeem:{client_ip(request)}", 30, 900)
    return await asyncio.to_thread(service.redeem_link_code, payload.code, payload.label)


@router.delete("/me/data")
async def delete_my_data(user: CurrentUser = Depends(current_user)):
    return await asyncio.to_thread(service.delete_user_data, user.id)

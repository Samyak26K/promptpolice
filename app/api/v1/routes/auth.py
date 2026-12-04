"""Account endpoints.

POST /auth/guest              -> new guest user + token (first run of extension / dashboard)
POST /auth/register           -> create account (a calling guest becomes the account, data kept)
POST /auth/login              -> sign in (a calling guest's data moves into the account)
POST /auth/logout             -> revoke this token
GET  /auth/me                 -> who am I
POST /auth/link-code          -> one-time code for "View in dashboard"
POST /auth/link-code/redeem   -> exchange code for a dashboard token (same user)
DELETE /me/data               -> delete all my checks and policies
"""

import asyncio

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.auth import service
from app.auth.deps import CurrentUser, current_user, optional_user

router = APIRouter()


class GuestIn(BaseModel):
    label: str = Field(default="", max_length=80)


class CredentialsIn(BaseModel):
    email: str = Field(..., max_length=254)
    password: str = Field(..., max_length=200)
    label: str = Field(default="", max_length=80)


class RedeemIn(BaseModel):
    code: str = Field(..., min_length=8, max_length=100)
    label: str = Field(default="", max_length=80)


@router.post("/auth/guest", status_code=201)
async def guest(payload: GuestIn | None = None):
    return await asyncio.to_thread(service.create_guest, payload.label if payload else "")


@router.post("/auth/register", status_code=201)
async def register(payload: CredentialsIn, user: CurrentUser | None = Depends(optional_user)):
    return await asyncio.to_thread(service.register, payload.email, payload.password, user.id if user else None, payload.label)


@router.post("/auth/login")
async def login(payload: CredentialsIn, user: CurrentUser | None = Depends(optional_user)):
    return await asyncio.to_thread(
        service.login, payload.email, payload.password, user.id if user else None, user.token if user else None, payload.label
    )


@router.post("/auth/logout", status_code=204)
async def logout(user: CurrentUser = Depends(current_user)):
    await asyncio.to_thread(service.revoke_token, user.token)


@router.get("/auth/me")
async def me(user: CurrentUser = Depends(current_user)):
    return {"id": user.id, "kind": user.kind, "email": user.email, "role": user.role, "daily_limit": user.daily_limit}


@router.post("/auth/link-code", status_code=201)
async def link_code(user: CurrentUser = Depends(current_user)):
    return await asyncio.to_thread(service.create_link_code, user.id)


@router.post("/auth/link-code/redeem")
async def redeem(payload: RedeemIn):
    return await asyncio.to_thread(service.redeem_link_code, payload.code, payload.label)


@router.delete("/me/data")
async def delete_my_data(user: CurrentUser = Depends(current_user)):
    return await asyncio.to_thread(service.delete_user_data, user.id)

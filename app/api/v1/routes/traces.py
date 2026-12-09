"""History (traces), dashboard statistics and server-side policies."""

import asyncio

from fastapi import APIRouter, Depends, HTTPException, Query

from app.auth.deps import CurrentUser, current_user

from app.db import repository
from app.models.api import PolicyCreate, PolicyUpdate
from app.services import builtin_rules

router = APIRouter()


# ------------------------------------------------------------------ traces
@router.get("/traces")
async def list_traces(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    risk: str | None = Query(None, pattern="^(low|medium|high)$"),
    source: str | None = Query(None, pattern="^(dashboard|extension|api)$"),
    model: str | None = Query(None, max_length=80),
    q: str | None = Query(None, max_length=200, description="search prompt/response text"),
    flagged: bool = Query(False, description="only traces with a contradicted claim"),
    user: CurrentUser = Depends(current_user),
):
    return await asyncio.to_thread(
        repository.list_traces, user_id=user.id, limit=limit, offset=offset, risk=risk, source=source, model=model, q=q, flagged_only=flagged
    )


@router.get("/traces/{trace_id}")
async def get_trace(trace_id: str, user: CurrentUser = Depends(current_user)):
    trace = await asyncio.to_thread(repository.get_trace, user.id, trace_id)
    if trace is None:
        raise HTTPException(status_code=404, detail="Trace not found")
    return trace


@router.delete("/traces/{trace_id}", status_code=204)
async def delete_trace(trace_id: str, user: CurrentUser = Depends(current_user)):
    if not await asyncio.to_thread(repository.delete_trace, user.id, trace_id):
        raise HTTPException(status_code=404, detail="Trace not found")


@router.delete("/traces")
async def clear_traces(user: CurrentUser = Depends(current_user)):
    return {"deleted": await asyncio.to_thread(repository.clear_traces, user.id)}


# ------------------------------------------------------------------- stats
@router.get("/stats")
async def get_stats(days: int = Query(30, ge=1, le=365), user: CurrentUser = Depends(current_user)):
    return await asyncio.to_thread(repository.stats, user.id, days)


# ---------------------------------------------------------------- policies
@router.get("/policies")
async def list_policies(user: CurrentUser = Depends(current_user)):
    return await asyncio.to_thread(repository.list_policies, user.id)


@router.post("/policies", status_code=201)
async def create_policy(payload: PolicyCreate, user: CurrentUser = Depends(current_user)):
    return await asyncio.to_thread(repository.create_policy, user.id, payload.model_dump())


@router.patch("/policies/{policy_id}")
async def update_policy(policy_id: str, payload: PolicyUpdate, user: CurrentUser = Depends(current_user)):
    updated = await asyncio.to_thread(repository.update_policy, user.id, policy_id, payload.model_dump(exclude_unset=True))
    if updated is None:
        raise HTTPException(status_code=404, detail="Policy not found")
    return updated


@router.delete("/policies/{policy_id}", status_code=204)
async def delete_policy(policy_id: str, user: CurrentUser = Depends(current_user)):
    if not await asyncio.to_thread(repository.delete_policy, user.id, policy_id):
        raise HTTPException(status_code=404, detail="Policy not found")


# ------------------------------------------------------- built-in rules (adjustable)
@router.get("/builtin-rules")
async def get_builtin_rules(user: CurrentUser = Depends(current_user)):
    """Personal data / Secrets / Medical details with this user's adjustments (dashboard + extension)."""
    saved = await asyncio.to_thread(repository.get_builtin_rules, user.id)
    return {"groups": builtin_rules.effective(saved)}


@router.put("/builtin-rules")
async def put_builtin_rules(payload: dict, user: CurrentUser = Depends(current_user)):
    """Save adjustments: {"personal": {"enabled", "action", "off": [item ids], "extra": [words]}, ...}."""
    try:
        cleaned = builtin_rules.clean(payload)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    await asyncio.to_thread(repository.set_builtin_rules, user.id, cleaned)
    return {"groups": builtin_rules.effective(cleaned)}


@router.delete("/builtin-rules")
async def reset_builtin_rules(user: CurrentUser = Depends(current_user)):
    """Reset to default."""
    await asyncio.to_thread(repository.set_builtin_rules, user.id, {})
    return {"groups": builtin_rules.effective({})}

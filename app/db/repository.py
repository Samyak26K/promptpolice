"""Data access for traces, stats and policies. Sync SQLAlchemy; call via asyncio.to_thread from routes."""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import func, or_, select

from app.db.database import session_scope
from app.db.models import Policy, Trace, TraceClaim, User
from app.models.api import EvaluateResponse
from app.services.detectors.pii_detector import PIIDetector

_pii = PIIDetector()
STATS_ROW_LIMIT = 20000


# ------------------------------------------------------------------ traces
def save_trace(
    result: EvaluateResponse,
    *,
    user_id: str,
    prompt: str,
    response: str,
    source: str,
    platform: str | None,
) -> str:
    rel = result.reliability
    fc = result.detectors.fact_check
    payload = result.model_dump(mode="json")
    with session_scope() as s:
        trace = Trace(
            user_id=user_id,
            request_id=result.meta.request_id,
            source=source,
            platform=platform,
            prompt=_pii.mask_text(prompt),
            response=_pii.mask_text(response),
            prompt_type=rel.prompt_type if rel else "factual",
            llm_provider=result.meta.llm_provider,
            llm_model=result.meta.llm_model,
            latency_ms=result.meta.latency_ms,
            degraded=result.meta.degraded,
            risk_level=result.summary.risk_level,
            score=result.summary.confidence,
            faithfulness=rel.faithfulness if rel else None,
            hallucination_rate=rel.hallucination_rate if rel else None,
            citation_coverage=rel.citation_coverage if rel else None,
            safety=rel.safety if rel else 1.0,
            relevance=result.relevance_score,
            toxicity=result.detectors.toxicity.score / 100,
            pii_count=result.detectors.pii.count,
            claims_checked=rel.claims_checked if rel else 0,
            supported=rel.supported if rel else 0,
            contradicted=rel.contradicted if rel else 0,
            unclear=rel.unclear if rel else 0,
            verdict=rel.verdict if rel else "",
            result=payload,
        )
        for idx, claim in enumerate(fc.claims if fc else []):
            trace.claims.append(
                TraceClaim(
                    idx=idx,
                    text=_pii.mask_text(claim.claim),
                    verdict=claim.verdict,
                    confidence=claim.confidence,
                    basis=claim.basis,
                    explanation=claim.explanation,
                    quote=claim.quote,
                    cited_sources=[c.model_dump() for c in claim.cited_sources],
                )
            )
        s.add(trace)
        s.flush()
        return trace.id


def _summary(t: Trace) -> dict[str, Any]:
    return {
        "id": t.id,
        "created_at": _as_utc(t.created_at).isoformat(),
        "source": t.source,
        "platform": t.platform,
        "prompt": t.prompt[:280],
        "response": t.response[:280],
        "prompt_type": t.prompt_type,
        "llm_provider": t.llm_provider,
        "llm_model": t.llm_model,
        "latency_ms": t.latency_ms,
        "degraded": t.degraded,
        "risk_level": t.risk_level,
        "score": t.score,
        "faithfulness": t.faithfulness,
        "hallucination_rate": t.hallucination_rate,
        "claims_checked": t.claims_checked,
        "supported": t.supported,
        "contradicted": t.contradicted,
        "unclear": t.unclear,
        "pii_count": t.pii_count,
        "verdict": t.verdict,
    }


def list_traces(
    *,
    user_id: str,
    limit: int = 50,
    offset: int = 0,
    risk: str | None = None,
    source: str | None = None,
    model: str | None = None,
    q: str | None = None,
    flagged_only: bool = False,
) -> dict[str, Any]:
    with session_scope() as s:
        stmt = select(Trace).where(Trace.user_id == user_id)
        if risk:
            stmt = stmt.where(Trace.risk_level == risk)
        if source:
            stmt = stmt.where(Trace.source == source)
        if model:
            stmt = stmt.where(Trace.llm_model == model)
        if flagged_only:
            stmt = stmt.where(Trace.contradicted > 0)
        if q:
            like = f"%{q}%"
            stmt = stmt.where(or_(Trace.prompt.ilike(like), Trace.response.ilike(like)))
        total = s.scalar(select(func.count()).select_from(stmt.subquery())) or 0
        rows = s.scalars(stmt.order_by(Trace.created_at.desc()).limit(limit).offset(offset)).all()
        return {"total": total, "limit": limit, "offset": offset, "items": [_summary(t) for t in rows]}


def _owned(s, model, obj_id: str, user_id: str):
    """The object if it belongs to this user (global policies belong to no one here)."""
    obj = s.get(model, obj_id)
    return obj if obj is not None and obj.user_id == user_id else None


def get_trace(user_id: str, trace_id: str) -> dict[str, Any] | None:
    with session_scope() as s:
        t = _owned(s, Trace, trace_id, user_id)
        return _detail(t) if t is not None else None


def get_trace_any(trace_id: str) -> dict[str, Any] | None:
    """Admin only: a check by id, whoever owns it."""
    with session_scope() as s:
        t = s.get(Trace, trace_id)
        return {**_detail(t), "user_id": t.user_id} if t is not None else None


def _detail(t: Trace) -> dict[str, Any]:
    return {
        **_summary(t),
        "prompt": t.prompt,
        "response": t.response,
        "request_id": t.request_id,
        "relevance": t.relevance,
        "toxicity": t.toxicity,
        "safety": t.safety,
        "citation_coverage": t.citation_coverage,
        "supported": t.supported,
        "unclear": t.unclear,
        "result": t.result,
    }


def delete_trace(user_id: str, trace_id: str) -> bool:
    with session_scope() as s:
        t = _owned(s, Trace, trace_id, user_id)
        if t is None:
            return False
        s.delete(t)
        return True


def clear_traces(user_id: str) -> int:
    with session_scope() as s:
        n = s.query(Trace).filter(Trace.user_id == user_id).delete()
        return n


# ------------------------------------------------------------------- stats
def stats(user_id: str, days: int = 30) -> dict[str, Any]:
    since = datetime.now(timezone.utc) - timedelta(days=days)
    with session_scope() as s:
        rows = s.scalars(
            select(Trace).where(Trace.user_id == user_id, Trace.created_at >= since).order_by(Trace.created_at.desc()).limit(STATS_ROW_LIMIT)
        ).all()
        top_contradicted = s.execute(
            select(TraceClaim.text, TraceClaim.explanation, Trace.created_at, Trace.id)
            .join(Trace, Trace.id == TraceClaim.trace_id)
            .where(TraceClaim.verdict == "contradicted", Trace.user_id == user_id, Trace.created_at >= since)
            .order_by(Trace.created_at.desc())
            .limit(10)
        ).all()

    n = len(rows)
    with_claims = [t for t in rows if t.claims_checked]
    total_claims = sum(t.claims_checked for t in rows)
    risk = Counter(t.risk_level for t in rows)

    daily: dict[str, dict[str, Any]] = defaultdict(lambda: {"traces": 0, "score_sum": 0.0, "high": 0, "contradicted_claims": 0})
    for t in rows:
        day = _as_utc(t.created_at).date().isoformat()
        d = daily[day]
        d["traces"] += 1
        d["score_sum"] += t.score
        d["high"] += t.risk_level == "high"
        d["contradicted_claims"] += t.contradicted

    by_model: dict[tuple[str, str], list[Trace]] = defaultdict(list)
    for t in rows:
        by_model[(t.llm_provider, t.llm_model)].append(t)

    return {
        "days": days,
        "totals": {
            "traces": n,
            "avg_score": _avg(t.score for t in rows),
            "high_risk": risk.get("high", 0),
            "flagged_hallucinations": sum(t.contradicted > 0 for t in rows),
            "claims_checked": total_claims,
            # micro-averaged over all claims, matching the report's definition
            "hallucination_rate": round(sum(t.contradicted for t in rows) / total_claims, 3) if total_claims else None,
            "faithfulness": round(sum(t.supported for t in rows) / total_claims, 3) if total_claims else None,
            "citation_coverage": _avg(t.citation_coverage for t in with_claims if t.citation_coverage is not None),
            "avg_latency_ms": _avg(t.latency_ms for t in rows),
            "degraded": sum(t.degraded for t in rows),
            "pii_exposures": sum(t.pii_count > 0 for t in rows),
        },
        "risk_distribution": {k: risk.get(k, 0) for k in ("low", "medium", "high")},
        "by_source": dict(Counter(t.source for t in rows)),
        "daily": [
            {
                "date": day,
                "traces": d["traces"],
                "avg_score": round(d["score_sum"] / d["traces"], 1),
                "high_risk": d["high"],
                "contradicted_claims": d["contradicted_claims"],
            }
            for day, d in sorted(daily.items())
        ],
        "by_model": [
            {
                "provider": provider,
                "model": model,
                "traces": len(items),
                "avg_score": _avg(t.score for t in items),
                "avg_latency_ms": _avg(t.latency_ms for t in items),
                "high_risk": sum(t.risk_level == "high" for t in items),
            }
            for (provider, model), items in sorted(by_model.items(), key=lambda kv: -len(kv[1]))
        ],
        "recent_contradictions": [
            {"claim": text, "explanation": expl, "created_at": _as_utc(ts).isoformat(), "trace_id": tid}
            for text, expl, ts, tid in top_contradicted
        ],
    }


# ---------------------------------------------------------------- policies
def _policy(p: Policy) -> dict[str, Any]:
    return {
        "id": p.id,
        "name": p.name,
        "category": p.category,
        "rules": p.rules,
        "action": p.action,
        "enabled": p.enabled,
        "is_global": bool(p.is_global),
        "created_at": _as_utc(p.created_at).isoformat(),
        "updated_at": _as_utc(p.updated_at).isoformat(),
    }


def list_policies(user_id: str, enabled_only: bool = False, include_global: bool = True) -> list[dict[str, Any]]:
    """The user's own policies, then (read-only for them) the global ones admins set for everyone."""
    with session_scope() as s:
        stmt = select(Policy).where(Policy.user_id == user_id, Policy.is_global.is_(False)).order_by(Policy.created_at)
        if enabled_only:
            stmt = stmt.where(Policy.enabled.is_(True))
        own = [_policy(p) for p in s.scalars(stmt).all()]
        if not include_global:
            return own
        gstmt = select(Policy).where(Policy.is_global.is_(True)).order_by(Policy.created_at)
        if enabled_only:
            gstmt = gstmt.where(Policy.enabled.is_(True))
        return own + [_policy(p) for p in s.scalars(gstmt).all()]


def create_policy(user_id: str, data: dict[str, Any]) -> dict[str, Any]:
    with session_scope() as s:
        p = Policy(user_id=user_id, **data)
        s.add(p)
        s.flush()
        return _policy(p)


def update_policy(user_id: str, policy_id: str, data: dict[str, Any]) -> dict[str, Any] | None:
    with session_scope() as s:
        p = _owned(s, Policy, policy_id, user_id)
        if p is None:
            return None
        for key, value in data.items():
            setattr(p, key, value)
        s.flush()
        return _policy(p)


def delete_policy(user_id: str, policy_id: str) -> bool:
    with session_scope() as s:
        p = _owned(s, Policy, policy_id, user_id)
        if p is None:
            return False
        s.delete(p)
        return True


# ----------------------------------------------------------------- helpers
def _avg(values) -> float | None:
    values = list(values)
    return round(sum(values) / len(values), 3) if values else None


def _as_utc(dt: datetime) -> datetime:
    # SQLite returns naive datetimes; treat them as UTC.
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


# ------------------------------------------------------- built-in rule adjustments
def get_builtin_rules(user_id: str) -> dict:
    """This user's adjustments to the built-in rules ({} = all defaults)."""
    with session_scope() as s:
        user = s.get(User, user_id)
        return dict(user.builtin_rules or {}) if user else {}


def set_builtin_rules(user_id: str, value: dict) -> None:
    with session_scope() as s:
        user = s.get(User, user_id)
        if user is not None:
            user.builtin_rules = value or None

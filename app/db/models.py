"""Tables: traces, trace_claims, policies, users, tokens, link_codes, audit_log, app_settings."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.database import Base


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _uuid() -> str:
    return uuid.uuid4().hex


class Trace(Base):
    __tablename__ = "traces"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=True)
    request_id: Mapped[str] = mapped_column(String(64), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)

    # where the evaluation came from
    source: Mapped[str] = mapped_column(String(20), default="api", index=True)   # dashboard | extension | api
    platform: Mapped[str | None] = mapped_column(String(40), nullable=True)       # chatgpt | claude | gemini ...

    # content (PII-masked before storage)
    prompt: Mapped[str] = mapped_column(Text)
    response: Mapped[str] = mapped_column(Text)
    prompt_type: Mapped[str] = mapped_column(String(20), default="factual")

    # model call / operational metadata
    llm_provider: Mapped[str] = mapped_column(String(20), default="")
    llm_model: Mapped[str] = mapped_column(String(80), default="", index=True)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    degraded: Mapped[bool] = mapped_column(Boolean, default=False)

    # reliability metrics
    risk_level: Mapped[str] = mapped_column(String(10), index=True)
    score: Mapped[float] = mapped_column(Float)
    faithfulness: Mapped[float | None] = mapped_column(Float, nullable=True)
    hallucination_rate: Mapped[float | None] = mapped_column(Float, nullable=True)
    citation_coverage: Mapped[float | None] = mapped_column(Float, nullable=True)
    safety: Mapped[float] = mapped_column(Float, default=1.0)
    relevance: Mapped[float] = mapped_column(Float, default=1.0)
    toxicity: Mapped[float] = mapped_column(Float, default=0.0)
    pii_count: Mapped[int] = mapped_column(Integer, default=0)
    claims_checked: Mapped[int] = mapped_column(Integer, default=0)
    supported: Mapped[int] = mapped_column(Integer, default=0)
    contradicted: Mapped[int] = mapped_column(Integer, default=0)
    unclear: Mapped[int] = mapped_column(Integer, default=0)
    verdict: Mapped[str] = mapped_column(Text, default="")

    # full API response for the detail view
    result: Mapped[dict] = mapped_column(JSON)

    claims: Mapped[list["TraceClaim"]] = relationship(
        back_populates="trace", cascade="all, delete-orphan", order_by="TraceClaim.idx"
    )

    __table_args__ = (
        Index("ix_traces_risk_created", "risk_level", "created_at"),
        Index("ix_traces_user_created", "user_id", "created_at"),
    )


class TraceClaim(Base):
    __tablename__ = "trace_claims"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    trace_id: Mapped[str] = mapped_column(ForeignKey("traces.id", ondelete="CASCADE"), index=True)
    idx: Mapped[int] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(Text)
    verdict: Mapped[str] = mapped_column(String(20), index=True)
    confidence: Mapped[float] = mapped_column(Float)
    basis: Mapped[str] = mapped_column(String(20))
    explanation: Mapped[str] = mapped_column(Text, default="")
    quote: Mapped[str] = mapped_column(Text, default="")
    cited_sources: Mapped[list] = mapped_column(JSON, default=list)

    trace: Mapped[Trace] = relationship(back_populates="claims")


class Policy(Base):
    __tablename__ = "policies"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=True)
    name: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(20))      # pii | medical | financial | custom
    rules: Mapped[list] = mapped_column(JSON, default=list)
    action: Mapped[str] = mapped_column(String(10))        # flag | warn | block
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    is_global: Mapped[bool] = mapped_column(Boolean, default=False, index=True)  # set by admins, applies to everyone
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)


class User(Base):
    """A guest (created automatically per browser / extension install) or a registered account."""

    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    kind: Mapped[str] = mapped_column(String(12), default="guest")          # guest | registered
    email: Mapped[str | None] = mapped_column(String(254), unique=True, nullable=True)
    name: Mapped[str | None] = mapped_column(String(80), nullable=True)                # full name, shown in the app
    google_sub: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)  # Google account ID
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    role: Mapped[str] = mapped_column(String(12), default="user")             # user | admin | superadmin
    suspended: Mapped[bool] = mapped_column(Boolean, default=False)
    daily_limit: Mapped[int | None] = mapped_column(Integer, nullable=True)   # None = the service default
    builtin_rules: Mapped[dict | None] = mapped_column(JSON, nullable=True)  # adjustments to built-in rules (app/services/builtin_rules.py)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class Token(Base):
    """Bearer token for one device (extension install, dashboard browser). Only a SHA-256 hash is stored."""

    __tablename__ = "tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    label: Mapped[str] = mapped_column(String(80), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)


class LinkCode(Base):
    """Short-lived, single-use code: the extension's "View in dashboard" opens the dashboard as the same user."""

    __tablename__ = "link_codes"

    code_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used: Mapped[bool] = mapped_column(Boolean, default=False)


class AuditLog(Base):
    """Every admin action: who did what to whom, and when."""

    __tablename__ = "audit_log"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)
    actor_id: Mapped[str | None] = mapped_column(String(32), nullable=True)   # kept even if the actor is deleted
    actor_email: Mapped[str] = mapped_column(String(254), default="")
    action: Mapped[str] = mapped_column(String(40), index=True)
    target_type: Mapped[str] = mapped_column(String(20), default="")
    target_id: Mapped[str] = mapped_column(String(64), default="")
    details: Mapped[dict] = mapped_column(JSON, default=dict)


class AppSetting(Base):
    """Service-wide settings a super admin can change without redeploying (key -> JSON value)."""

    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    value: Mapped[dict | list | int | str | bool | None] = mapped_column(JSON, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)

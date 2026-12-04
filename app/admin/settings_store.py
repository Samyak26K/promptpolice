"""Service settings a super admin can change at runtime (stored in app_settings, cached for 30 s)."""

from __future__ import annotations

import time
from threading import Lock
from typing import Any

from app.core.config import settings as env
from app.db.database import session_scope
from app.db.models import AppSetting

# key -> (default, validator description). Defaults come from the environment where one exists.
DEFAULTS: dict[str, Any] = {
    "signups_enabled": True,              # can people create email accounts?
    "default_daily_limit": None,          # None = DAILY_CHECK_LIMIT from .env
    "retention_days": 0,                  # delete checks older than this; 0 = keep forever
    "store_checks": True,                 # save checks at all (privacy switch for the whole service)
}

_cache: dict[str, Any] = {}
_cache_at = 0.0
_lock = Lock()
TTL = 30.0


def _load() -> dict[str, Any]:
    global _cache, _cache_at
    with _lock:
        if time.time() - _cache_at < TTL and _cache:
            return _cache
        with session_scope() as s:
            rows = {r.key: r.value for r in s.query(AppSetting).all()}
        _cache = {k: rows.get(k, v) for k, v in DEFAULTS.items()}
        _cache_at = time.time()
        return _cache


def get(key: str) -> Any:
    return _load().get(key, DEFAULTS.get(key))


def all_settings() -> dict[str, Any]:
    data = dict(_load())
    data["effective_daily_limit"] = default_daily_limit()
    return data


def default_daily_limit() -> int:
    value = get("default_daily_limit")
    return int(value) if isinstance(value, int) and value >= 0 else env.daily_check_limit


def update(changes: dict[str, Any]) -> dict[str, Any]:
    global _cache_at
    unknown = set(changes) - set(DEFAULTS)
    if unknown:
        raise ValueError(f"Unknown settings: {', '.join(sorted(unknown))}")
    with session_scope() as s:
        for key, value in changes.items():
            row = s.get(AppSetting, key)
            if row is None:
                s.add(AppSetting(key=key, value=value))
            else:
                row.value = value
    with _lock:
        _cache_at = 0.0
    return all_settings()


def clear_cache() -> None:
    global _cache_at
    with _lock:
        _cache_at = 0.0

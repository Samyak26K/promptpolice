"""Per-user daily limit on LLM-backed calls, so one user can't use up the shared free quota.

In-memory (resets on restart, per process). Good enough for a single small deployment;
move to the database or Redis if the API runs on several instances.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone
from threading import Lock

from app.core.config import settings
from app.core.errors import AppError

_counts: dict[tuple[str, str], int] = defaultdict(int)
_lock = Lock()


def check_daily_limit(user_id: str) -> None:
    limit = settings.daily_check_limit
    if limit <= 0:
        return
    day = datetime.now(timezone.utc).date().isoformat()
    with _lock:
        if len(_counts) > 50_000:
            _counts.clear()
        key = (user_id, day)
        if _counts[key] >= limit:
            raise AppError(
                code="DAILY_LIMIT",
                message=f"You've reached today's limit of {limit} checks. It resets at midnight UTC.",
                status_code=429,
            )
        _counts[key] += 1


def reset_limits() -> None:
    with _lock:
        _counts.clear()

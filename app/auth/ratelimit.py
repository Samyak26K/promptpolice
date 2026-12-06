"""Small in-memory rate limiter (per process). Enough for one server; use Redis if we run several.

hit(key, limit, window) -> raises 429 when `key` was used more than `limit` times in `window` seconds.
Login failures use fail()/clear() so a correct password resets the counter.
"""

from __future__ import annotations

import threading
import time
from collections import defaultdict, deque

from app.core.errors import AppError

_hits: dict[str, deque] = defaultdict(deque)
_lock = threading.Lock()


def _count(key: str, window: float, add: bool) -> int:
    now = time.monotonic()
    with _lock:
        q = _hits[key]
        while q and now - q[0] > window:
            q.popleft()
        if add:
            q.append(now)
        return len(q)


def hit(key: str, limit: int, window: float, message: str = "Too many requests. Try again in a few minutes.") -> None:
    if _count(key, window, add=True) > limit:
        raise AppError(code="RATE_LIMITED", message=message, status_code=429)


def check(key: str, limit: int, window: float, message: str) -> None:
    if _count(key, window, add=False) >= limit:
        raise AppError(code="RATE_LIMITED", message=message, status_code=429)


def fail(key: str, window: float) -> None:
    _count(key, window, add=True)


def clear(key: str) -> None:
    with _lock:
        _hits.pop(key, None)


def reset_all() -> None:
    with _lock:
        _hits.clear()

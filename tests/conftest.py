"""Point the app at a throwaway SQLite database before anything imports it."""

import os
import tempfile
from pathlib import Path

_DB = Path(tempfile.mkdtemp(prefix="veril-test-")) / "test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_DB.as_posix()}"
os.environ["STORE_TRACES"] = "true"

from app.db.database import init_db  # noqa: E402

init_db()

import pytest  # noqa: E402

from app.auth import ratelimit  # noqa: E402


@pytest.fixture(autouse=True)
def _fresh_rate_limits():
    """Every test starts with empty rate-limit counters (they're per process)."""
    ratelimit.reset_all()
    yield

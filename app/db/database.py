"""Database engine/session setup.

Local dev:  DATABASE_URL=sqlite:///./veril.db   (default, zero setup)
Production: DATABASE_URL=postgresql://user:pass@host/db  (e.g. Neon) - driver is added automatically.
"""

from __future__ import annotations

from contextlib import contextmanager
from typing import Iterator

from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import settings


class Base(DeclarativeBase):
    pass


def normalize_url(url: str) -> str:
    url = (url or "sqlite:///./veril.db").strip()
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    if url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    return url


def make_engine(url: str):
    url = normalize_url(url)
    if url.startswith("sqlite"):
        engine = create_engine(url, connect_args={"check_same_thread": False})

        @event.listens_for(engine, "connect")
        def _sqlite_fk(dbapi_conn, _):  # enable ON DELETE CASCADE in SQLite
            dbapi_conn.execute("PRAGMA foreign_keys=ON")

        return engine
    return create_engine(url, pool_pre_ping=True, pool_size=5, max_overflow=5)


engine = make_engine(settings.database_url)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


def init_db() -> None:
    """Bring the database to the latest schema with Alembic (migrations/versions).

    - Empty database (e.g. a new Neon DB): runs every migration, which creates the tables.
    - Database made before Alembic (local veril.db): patched once with _add_missing_columns(),
      then stamped as the baseline so later migrations apply normally.
    Schema changes from now on: edit models.py, then
      .venv\\Scripts\\python.exe -m alembic revision --autogenerate -m "what changed"
    and review the generated file; it runs on the next start.
    """
    from pathlib import Path

    from alembic import command
    from alembic.config import Config
    from sqlalchemy import inspect

    from app.db import models  # noqa: F401  (register tables)

    root = Path(__file__).resolve().parents[2]
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "migrations"))
    cfg.attributes["configure_logger"] = False

    tables = set(inspect(engine).get_table_names())
    with engine.begin() as conn:
        cfg.attributes["connection"] = conn
        if tables and "alembic_version" not in tables:
            Base.metadata.create_all(conn)
            _add_missing_columns(conn)
            command.stamp(cfg, BASELINE)
        command.upgrade(cfg, "head")


BASELINE = "664083e0a3a7"


def _add_missing_columns(conn) -> None:
    """Patch databases created before Alembic (columns added in sessions 8 and 14-16)."""
    from sqlalchemy import inspect, text

    inspector = inspect(conn)
    for table in ("traces", "policies"):
        if table in inspector.get_table_names():
            cols = {c["name"] for c in inspector.get_columns(table)}
            if "user_id" not in cols:
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN user_id VARCHAR(32)"))
                conn.execute(text(f"CREATE INDEX IF NOT EXISTS ix_{table}_user_id ON {table} (user_id)"))
    # admin panel (roles, suspension, per-user limits, global policies)
    added = {
        "users": [("role", "VARCHAR(12) DEFAULT 'user' NOT NULL"), ("suspended", "BOOLEAN DEFAULT FALSE NOT NULL"),
                  ("daily_limit", "INTEGER"), ("name", "VARCHAR(80)"), ("google_sub", "VARCHAR(64)")],
        "policies": [("is_global", "BOOLEAN DEFAULT FALSE NOT NULL")],
    }
    for table, columns in added.items():
        if table not in inspector.get_table_names():
            continue
        have = {c["name"] for c in inspector.get_columns(table)}
        for name, ddl in columns:
            if name not in have:
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}"))
    names = set(inspector.get_table_names())
    for table, sql in (
        ("policies", "CREATE INDEX IF NOT EXISTS ix_policies_is_global ON policies (is_global)"),
        ("traces", "CREATE INDEX IF NOT EXISTS ix_traces_user_created ON traces (user_id, created_at)"),
        ("users", "CREATE UNIQUE INDEX IF NOT EXISTS uq_users_google_sub ON users (google_sub)"),
    ):
        if table in names:
            conn.execute(text(sql))


@contextmanager
def session_scope() -> Iterator[Session]:
    session = SessionLocal()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()

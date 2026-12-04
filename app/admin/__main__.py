"""Command-line admin tasks. The first super admin can only be created here, never from the web.

    .venv\\Scripts\\python.exe -m app.admin create-superadmin you@example.com
    .venv\\Scripts\\python.exe -m app.admin list-admins

If the email already has an account it is promoted; otherwise you're asked for a password.
"""

from __future__ import annotations

import argparse
import getpass
import sys

from sqlalchemy import select

from app.core.errors import AppError
from app.db.database import init_db, session_scope
from app.db.models import User


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.admin", description="VeriL admin tasks")
    sub = parser.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("create-superadmin", help="create or promote the super admin")
    c.add_argument("email")
    c.add_argument("--password", help="only for scripts; leave out to be asked safely")
    sub.add_parser("list-admins", help="show admins and super admins")
    args = parser.parse_args(argv)

    init_db()
    if args.cmd == "list-admins":
        with session_scope() as s:
            rows = s.scalars(select(User).where(User.role.in_(("admin", "superadmin"))).order_by(User.role.desc())).all()
            for u in rows:
                print(f"{u.role:<11} {u.email}{'  (suspended)' if u.suspended else ''}")
            if not rows:
                print("No admins yet. Create one with: python -m app.admin create-superadmin you@example.com")
        return 0

    from app.admin.service import make_superadmin

    with session_scope() as s:
        exists = s.scalar(select(User).where(User.email == args.email.strip().lower())) is not None
    password = args.password
    if not exists and not password:
        password = getpass.getpass("New account - choose a password (8+ characters): ")
        if password != getpass.getpass("Repeat the password: "):
            print("Passwords don't match.", file=sys.stderr)
            return 1
    try:
        _, created = make_superadmin(args.email, password)
    except AppError as exc:
        print(exc.message, file=sys.stderr)
        return 1
    print(f"{'Created' if created else 'Promoted'} {args.email.strip().lower()} as super admin. Sign in on the dashboard to see Admin.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

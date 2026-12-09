"""Live end-to-end smoke test against a running backend (not part of pytest: it calls the real AI once).

    $env:VERIL_SUPER_EMAIL="you@example.com"; $env:VERIL_SUPER_PASSWORD="..."
    .venv\\Scripts\\python.exe tests\\live\\smoke.py [--base http://127.0.0.1:8001]

Walks every role: guest -> two users (isolation) -> super admin creates an admin -> admin suspends a
user and can't see the super admin's data -> cleanup. Every account it makes is deleted at the end.
"""

from __future__ import annotations

import argparse
import os
import sys
import time
import uuid

import httpx

RESULTS: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> bool:
    RESULTS.append((name, ok, detail))
    print(f"  {'PASS' if ok else 'FAIL'}  {name}{'  - ' + detail if detail and not ok else ''}")
    return ok


class Client:
    def __init__(self, base: str, token: str = ""):
        self.http = httpx.Client(base_url=base, timeout=60)
        self.token = token

    def call(self, method: str, path: str, **kw) -> httpx.Response:
        headers = {"Authorization": f"Bearer {self.token}"} if self.token else {}
        return self.http.request(method, f"/api/v1{path}" if not path.startswith("/health") else path, headers=headers, **kw)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8001")
    args = ap.parse_args()
    su_email, su_pw = os.environ.get("VERIL_SUPER_EMAIL"), os.environ.get("VERIL_SUPER_PASSWORD")
    if not su_email or not su_pw:
        print("Set VERIL_SUPER_EMAIL and VERIL_SUPER_PASSWORD first.")
        return 2
    run = uuid.uuid4().hex[:6]
    made: list[str] = []
    base = args.base

    print("Health")
    h = httpx.get(f"{base}/health", timeout=15).json()
    check("backend running", h.get("backend") == "running")
    check("AI provider working", h.get("llm") == "working", str(h.get("llm_detail")))

    print("Guest")
    g = Client(base)
    r = g.call("POST", "/auth/guest", json={"label": "smoke"})
    check("guest token issued", r.status_code == 201)
    g.token = r.json()["token"]
    r = g.call("POST", "/policies", json={"name": "Smoke word", "category": "custom", "rules": ["smokeword"], "action": "warn"})
    check("create policy", r.status_code == 201)
    pid = r.json().get("id")
    t0 = time.time()
    r = g.call("POST", "/evaluate", json={"prompt": "What is the capital of Australia? smokeword",
                                          "response": "The capital of Australia is Sydney.", "source": "api"})
    ok = check("evaluate answer", r.status_code == 200, r.text[:200])
    if ok:
        res = r.json()
        check("wrong claim caught (Sydney)", res["reliability"]["contradicted"] >= 1, str(res["reliability"]))
        check("risk is high", res["summary"]["risk_level"] == "high")
        check("own policy applied", any(p["name"] == "Smoke word" and p["detected"] for p in res["policy_results"]))
        check(f"answered in {time.time() - t0:.1f}s (< 30 s)", time.time() - t0 < 30)
        tid = res["meta"]["trace_id"]
        check("saved to history", any(t["id"] == tid for t in g.call("GET", "/traces").json()["items"]))
        check("stats include it", g.call("GET", "/stats").json()["totals"]["traces"] >= 1)
    check("invalid regex rule refused", g.call("POST", "/policies", json={"name": "bad", "category": "custom", "rules": ["(a+)+"], "action": "flag"}).status_code == 422)
    check("guest can't open admin", g.call("GET", "/admin/overview").status_code == 403)

    print("Users and isolation")
    a, b = Client(base, g.token), Client(base)
    r = a.call("POST", "/auth/register", json={"name": "Smoke A", "email": f"smoke-a-{run}@example.com", "password": "smokepass1"})
    check("guest registers (keeps data)", r.status_code == 201, r.text[:200])
    a.token = r.json().get("token", a.token)
    me = a.call("GET", "/auth/me").json()
    made.append(me["id"])
    check("name saved", me.get("name") == "Smoke A")
    check("guest checks moved into account", a.call("GET", "/traces").json()["total"] >= 1)
    r = b.call("POST", "/auth/guest", json={})
    b.token = r.json()["token"]
    r = b.call("POST", "/auth/register", json={"name": "Smoke B", "email": f"smoke-b-{run}@example.com", "password": "smokepass1"})
    b.token = r.json().get("token", b.token)
    made.append(b.call("GET", "/auth/me").json()["id"])
    if ok:
        check("user B can't read A's check", b.call("GET", f"/traces/{tid}").status_code == 404)
        check("user B can't delete A's check", b.call("DELETE", f"/traces/{tid}").status_code == 404)
    check("user B can't edit A's policy", b.call("PATCH", f"/policies/{pid}", json={"enabled": False}).status_code == 404)
    check("duplicate email refused", b.call("POST", "/auth/register", json={"name": "X", "email": f"smoke-a-{run}@example.com", "password": "smokepass1"}).status_code in (400, 409))
    check("wrong current password refused", a.call("POST", "/auth/password", json={"current_password": "nope-nope", "new_password": "smokepass2"}).status_code in (400, 401, 403))
    check("password change", a.call("POST", "/auth/password", json={"current_password": "smokepass1", "new_password": "smokepass2"}).status_code == 200)
    check("sign in with new password", Client(base).call("POST", "/auth/login", json={"email": f"smoke-a-{run}@example.com", "password": "smokepass2"}).status_code == 200)
    check("user can't open admin", a.call("GET", "/admin/users").status_code == 403)

    print("Super admin and admin")
    su = Client(base)
    r = su.call("POST", "/auth/login", json={"email": su_email, "password": su_pw, "label": "smoke test"})
    if not check("super admin signs in", r.status_code == 200, r.text[:200]):
        return report(base, su, made)
    su.token = r.json()["token"]
    r = su.call("POST", "/admin/users", json={"name": "Smoke Admin", "email": f"smoke-admin-{run}@example.com", "password": "smokepass1", "role": "admin"})
    check("super admin creates an admin", r.status_code == 201, r.text[:200])
    adm_id = r.json().get("id") or r.json().get("user", {}).get("id")
    if adm_id:
        made.append(adm_id)
    ad = Client(base)
    ad.token = ad.call("POST", "/auth/login", json={"email": f"smoke-admin-{run}@example.com", "password": "smokepass1"}).json().get("token", "")
    check("admin sees overview", ad.call("GET", "/admin/overview").status_code == 200)
    users = ad.call("GET", "/admin/users", params={"q": f"smoke-a-{run}"}).json()
    check("admin finds user by email", any(u["email"] == f"smoke-a-{run}@example.com" for u in users.get("items", [])))
    su_id = su.call("GET", "/auth/me").json()["id"]
    detail = ad.call("GET", f"/admin/users/{su_id}").json()
    check("admin can't see super admin's checks", detail.get("private") is True and not detail.get("recent_checks"))
    check("admin can't suspend super admin", ad.call("POST", f"/admin/users/{su_id}/suspend", json={"suspended": True}).status_code == 403)
    check("admin can't change roles", ad.call("PATCH", f"/admin/users/{made[0]}/role", json={"role": "admin"}).status_code == 403)
    check("admin can't create accounts", ad.call("POST", "/admin/users", json={"name": "x", "email": f"x-{run}@example.com", "password": "smokepass1", "role": "user"}).status_code == 403)
    check("admin suspends user A", ad.call("POST", f"/admin/users/{made[0]}/suspend", json={"suspended": True, "reason": "smoke test"}).status_code == 200)
    check("suspended user is blocked", Client(base).call("POST", "/auth/login", json={"email": f"smoke-a-{run}@example.com", "password": "smokepass2"}).status_code == 403)
    check("admin unsuspends user A", ad.call("POST", f"/admin/users/{made[0]}/suspend", json={"suspended": False}).status_code == 200)
    audit = su.call("GET", "/admin/audit", params={"limit": 20}).json()
    items = audit.get("items", audit if isinstance(audit, list) else [])
    check("actions in the audit log", any("suspend" in str(i.get("action", "")) for i in items))
    return report(base, su, made)


def report(base: str, su: Client, made: list[str]) -> int:
    print("Cleanup")
    for uid in made:
        r = su.call("DELETE", f"/admin/users/{uid}") if su.token else None
        check(f"deleted test account {uid[:8]}", r is not None and r.status_code in (200, 204))
    if su.token:
        su.call("POST", "/auth/logout")
    passed = sum(ok for _, ok, _ in RESULTS)
    print(f"\n{passed}/{len(RESULTS)} passed")
    return 0 if passed == len(RESULTS) else 1


if __name__ == "__main__":
    sys.exit(main())

"""Security walls: who can see what, brute-force protection, sessions, Google sign-in, input safety."""

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy import update

from app.admin import settings_store
from app.auth import limits, service
from app.core.config import settings
from app.core.dependencies import get_evaluation_pipeline
from app.db.database import session_scope
from app.db.models import Token
from app.main import app
from tests.helpers import guest_client
from tests.unit.test_admin import account, bearer, email
from tests.unit.test_storage import FakePipeline

EVAL = {"prompt": "Who painted the Mona Lisa?", "response": "Leonardo da Vinci painted it."}


def setup_function():
    app.dependency_overrides[get_evaluation_pipeline] = lambda: FakePipeline()
    limits.reset_limits()
    settings_store.update({"signups_enabled": True, "store_checks": True, "retention_days": 0})


def teardown_function():
    app.dependency_overrides.clear()


def check_of(client) -> str:
    return client.post("/api/v1/evaluate", json=EVAL).json()["meta"]["trace_id"]


def test_users_cannot_reach_each_others_data_or_admin_routes():
    a, b = guest_client(), guest_client()
    tid = check_of(a)
    pid = a.post("/api/v1/policies", json={"name": "p", "category": "custom", "rules": ["x"], "action": "warn"}).json()["id"]
    assert b.get(f"/api/v1/traces/{tid}").status_code == 404
    assert b.delete(f"/api/v1/traces/{tid}").status_code == 404
    assert b.patch(f"/api/v1/policies/{pid}", json={"enabled": False}).status_code == 404
    assert tid not in [t["id"] for t in b.get("/api/v1/traces").json()["items"]]
    for path in ("/api/v1/admin/overview", "/api/v1/admin/users", "/api/v1/admin/checks", "/api/v1/admin/audit"):
        assert b.get(path).status_code == 403


def test_admins_cannot_read_other_admins_or_super_admin_checks():
    boss, boss_id, _ = account("superadmin")
    admin, admin_id, _ = account("admin")
    user, user_id, _ = account()
    boss_check, user_check = check_of(boss), check_of(user)

    listed = [t["id"] for t in admin.get("/api/v1/admin/checks", params={"limit": 200}).json()["items"]]
    assert user_check in listed and boss_check not in listed
    assert admin.get(f"/api/v1/admin/checks/{boss_check}").status_code == 404
    assert admin.delete(f"/api/v1/admin/checks/{boss_check}").status_code == 404
    detail = admin.get(f"/api/v1/admin/users/{boss_id}").json()
    assert detail["private"] is True and detail["recent_checks"] == []
    assert admin.get(f"/api/v1/admin/users/{user_id}").json()["recent_checks"]
    # the super admin sees everything
    assert boss.get(f"/api/v1/admin/checks/{user_check}").status_code == 200
    assert boss.get(f"/api/v1/admin/users/{admin_id}").json()["private"] is False


def test_password_hash_never_leaves_the_server():
    boss, _, _ = account("superadmin")
    _, uid, _ = account()
    text = boss.get(f"/api/v1/admin/users/{uid}").text + boss.get("/api/v1/admin/users").text
    assert "password" not in text and "scrypt" not in text and "token_hash" not in text


def test_login_locks_after_five_wrong_passwords():
    _, _, addr = account()
    c = TestClient(app)
    for _ in range(5):
        assert c.post("/api/v1/auth/login", json={"email": addr, "password": "wrong-pass"}).status_code == 401
    locked = c.post("/api/v1/auth/login", json={"email": addr, "password": "longenough"})
    assert locked.status_code == 429  # even the right password waits now
    assert c.post("/api/v1/auth/login", json={"email": email(), "password": "x"}).status_code == 401  # same answer for unknown emails


def test_suspended_account_cannot_sign_in():
    boss, _, _ = account("superadmin")
    _, uid, addr = account()
    boss.post(f"/api/v1/admin/users/{uid}/suspend", json={"suspended": True})
    assert TestClient(app).post("/api/v1/auth/login", json={"email": addr, "password": "longenough"}).status_code == 403


def test_register_needs_a_name_and_returns_it():
    c = TestClient(app)
    assert c.post("/api/v1/auth/register", json={"email": email(), "password": "longenough"}).status_code == 422
    res = c.post("/api/v1/auth/register", json={"name": "  Asha   Rao ", "email": email(), "password": "longenough"}).json()
    assert res["user"]["name"] == "Asha Rao"
    me = bearer(res["token"])
    assert me.patch("/api/v1/auth/me", json={"name": "Asha R."}).json()["name"] == "Asha R."


def test_change_password_signs_out_other_devices_only():
    phone, _, addr = account()
    laptop = bearer(TestClient(app).post("/api/v1/auth/login", json={"email": addr, "password": "longenough"}).json()["token"])
    assert phone.post("/api/v1/auth/password", json={"current_password": "nope-nope", "new_password": "brand-new-1"}).status_code == 401
    assert phone.post("/api/v1/auth/password", json={"current_password": "longenough", "new_password": "brand-new-1"}).status_code == 200
    assert phone.get("/api/v1/auth/me").status_code == 200
    assert laptop.get("/api/v1/auth/me").status_code == 401
    assert TestClient(app).post("/api/v1/auth/login", json={"email": addr, "password": "brand-new-1"}).status_code == 200


def test_unused_signed_in_device_expires_but_guests_do_not():
    c, uid, _ = account()
    g = guest_client()
    old = datetime.now(timezone.utc) - timedelta(days=settings.token_idle_days + 1)
    with session_scope() as s:
        s.execute(update(Token).values(last_used_at=old))
    assert c.get("/api/v1/auth/me").status_code == 401
    assert g.get("/api/v1/auth/me").status_code == 200


def test_google_sign_in(monkeypatch):
    assert TestClient(app).get("/api/v1/auth/providers").json()["google_client_id"] in (None, settings.google_client_id)
    monkeypatch.setattr(settings, "google_client_id", "")
    assert TestClient(app).post("/api/v1/auth/google", json={"credential": "x" * 40}).status_code == 503

    addr = email()
    info = {"sub": "g-" + addr, "email": addr, "name": "Google Person"}
    monkeypatch.setattr(service, "verify_google_credential", lambda cred: info)
    g = guest_client()
    tid = check_of(g)
    res = g.post("/api/v1/auth/google", json={"credential": "x" * 40})
    assert res.status_code == 200 and res.json()["user"]["name"] == "Google Person"
    me = bearer(res.json()["token"])
    assert tid in [t["id"] for t in me.get("/api/v1/traces").json()["items"]]  # guest checks kept
    again = TestClient(app).post("/api/v1/auth/google", json={"credential": "x" * 40}).json()
    assert again["user"]["id"] == res.json()["user"]["id"]  # same account next time


def test_guest_creation_is_rate_limited():
    c = TestClient(app)
    codes = [c.post("/api/v1/auth/guest").status_code for _ in range(31)]
    assert codes[:30] == [201] * 30 and codes[30] == 429


def test_dangerous_policy_regex_is_refused():
    g = guest_client()
    bad = g.post("/api/v1/policies", json={"name": "p", "category": "custom", "rules": ["(a+)+$"], "action": "warn"})
    assert bad.status_code == 422 and "repeat" in bad.json()["error"]["message"]


def test_security_headers():
    r = TestClient(app).get("/health")
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["x-frame-options"] == "DENY"

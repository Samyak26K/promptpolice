"""Admin panel: role checks, user management, global policies, settings, audit log."""

import uuid

from fastapi.testclient import TestClient

from app.admin import settings_store
from app.admin.service import make_superadmin
from app.auth import limits
from app.core.dependencies import get_evaluation_pipeline
from app.main import app
from tests.helpers import guest_client
from tests.unit.test_storage import FakePipeline


def email() -> str:
    return f"admin-{uuid.uuid4().hex[:8]}@example.com"


def bearer(token: str) -> TestClient:
    return TestClient(app, headers={"Authorization": f"Bearer {token}"})


def account(role: str = "user") -> tuple[TestClient, str, str]:
    """A registered account with the given role: (client, user_id, email)."""
    addr = email()
    res = TestClient(app).post("/api/v1/auth/register", json={"name": "Test User", "email": addr, "password": "longenough"}).json()
    uid = res["user"]["id"]
    if role == "superadmin":
        make_superadmin(addr, None)
    elif role == "admin":
        boss, _, _ = account("superadmin")
        assert boss.patch(f"/api/v1/admin/users/{uid}/role", json={"role": "admin"}).status_code == 200
    return bearer(res["token"]), uid, addr


def setup_function():
    app.dependency_overrides[get_evaluation_pipeline] = lambda: FakePipeline()
    limits.reset_limits()
    settings_store.update({"signups_enabled": True, "default_daily_limit": None, "store_checks": True, "retention_days": 0})


def teardown_function():
    app.dependency_overrides.clear()


def test_admin_routes_need_admin_role():
    user, _, _ = account()
    assert user.get("/api/v1/admin/overview").status_code == 403
    assert guest_client().get("/api/v1/admin/users").status_code == 403
    assert TestClient(app).get("/api/v1/admin/users").status_code == 401
    admin, _, _ = account("admin")
    assert admin.get("/api/v1/admin/overview").status_code == 200
    assert admin.get("/api/v1/auth/me").json()["role"] == "admin"


def test_only_superadmin_changes_roles_settings_and_deletes():
    admin, _, _ = account("admin")
    _, uid, _ = account()
    assert admin.patch(f"/api/v1/admin/users/{uid}/role", json={"role": "admin"}).status_code == 403
    assert admin.delete(f"/api/v1/admin/users/{uid}").status_code == 403
    assert admin.put("/api/v1/admin/settings", json={"signups_enabled": False}).status_code == 403
    assert admin.get("/api/v1/admin/settings").status_code == 200


def test_suspend_blocks_the_user_and_signs_them_out():
    admin, _, _ = account("admin")
    user, uid, _ = account()
    assert user.get("/api/v1/traces").status_code == 200
    assert admin.post(f"/api/v1/admin/users/{uid}/suspend", json={"suspended": True, "reason": "spam"}).json()["suspended"]
    assert user.get("/api/v1/traces").status_code == 401  # tokens revoked
    assert admin.post(f"/api/v1/admin/users/{uid}/suspend", json={"suspended": False}).status_code == 200


def test_admin_cannot_touch_other_admins_or_themselves():
    admin, admin_id, _ = account("admin")
    other, other_id, _ = account("admin")
    assert admin.post(f"/api/v1/admin/users/{other_id}/suspend", json={"suspended": True}).status_code == 403
    assert admin.post(f"/api/v1/admin/users/{admin_id}/suspend", json={"suspended": True}).status_code == 400


def test_per_user_daily_limit():
    admin, _, _ = account("admin")
    user, uid, _ = account()
    admin.patch(f"/api/v1/admin/users/{uid}/limit", json={"daily_limit": 1})
    assert user.post("/api/v1/evaluate", json={"prompt": "p", "response": "r"}).status_code == 200
    res = user.post("/api/v1/evaluate", json={"prompt": "p", "response": "r"})
    assert res.status_code == 429 and res.json()["error"]["code"] == "DAILY_LIMIT"
    admin.patch(f"/api/v1/admin/users/{uid}/limit", json={"daily_limit": -1})  # unlimited
    assert user.post("/api/v1/evaluate", json={"prompt": "p", "response": "r"}).status_code == 200


def test_global_policy_applies_to_everyone_and_is_read_only_for_users():
    admin, _, _ = account("admin")
    pid = admin.post("/api/v1/admin/policies", json={"name": "No Aadhaar", "category": "pii",
                                                     "rules": [r"\d{4} \d{4} \d{4}"], "action": "block"}).json()["id"]
    try:
        pipe = FakePipeline()
        app.dependency_overrides[get_evaluation_pipeline] = lambda: pipe
        user = guest_client()
        listed = user.get("/api/v1/policies").json()
        assert any(p["id"] == pid and p["is_global"] for p in listed)
        user.post("/api/v1/evaluate", json={"prompt": "p", "response": "r"})
        assert "No Aadhaar" in [p.name for p in pipe.seen_policies]
        assert user.patch(f"/api/v1/policies/{pid}", json={"enabled": False}).status_code == 404
        assert user.delete(f"/api/v1/policies/{pid}").status_code == 404
    finally:  # global policies affect every other test
        assert admin.delete(f"/api/v1/admin/policies/{pid}").status_code == 204


def test_settings_signups_and_audit_log():
    boss, _, _ = account("superadmin")
    assert boss.put("/api/v1/admin/settings", json={"signups_enabled": False}).json()["signups_enabled"] is False
    res = TestClient(app).post("/api/v1/auth/register", json={"name": "Test User", "email": email(), "password": "longenough"})
    assert res.status_code == 403 and res.json()["error"]["code"] == "SIGNUPS_CLOSED"
    actions = [r["action"] for r in boss.get("/api/v1/admin/audit").json()["items"]]
    assert "settings.update" in actions


def test_superadmin_deletes_user_and_data_and_cannot_demote_last_superadmin():
    boss, boss_id, _ = account("superadmin")
    user, uid, _ = account()
    user.post("/api/v1/evaluate", json={"prompt": "p", "response": "r"})
    assert boss.get("/api/v1/admin/checks", params={"user_id": uid}).json()["total"] == 1
    assert boss.delete(f"/api/v1/admin/users/{uid}").json()["deleted_checks"] == 1
    assert boss.get(f"/api/v1/admin/users/{uid}").status_code == 404
    assert boss.patch(f"/api/v1/admin/users/{boss_id}/role", json={"role": "user"}).status_code == 400  # not on yourself


def test_guests_cannot_be_made_admin():
    boss, _, _ = account("superadmin")
    gid = guest_client().get("/api/v1/auth/me").json()["id"]
    assert boss.patch(f"/api/v1/admin/users/{gid}/role", json={"role": "admin"}).status_code == 422


def test_superadmin_creates_and_edits_accounts():
    boss, boss_id, _ = account("superadmin")
    admin, _, _ = account("admin")
    addr = email()
    body = {"name": "New Admin", "email": addr, "password": "longenough", "role": "admin"}
    assert admin.post("/api/v1/admin/users", json=body).status_code == 403
    res = boss.post("/api/v1/admin/users", json=body)
    assert res.status_code == 201 and res.json()["role"] == "admin"
    uid = res.json()["id"]
    assert boss.post("/api/v1/admin/users", json=body).status_code == 409
    assert boss.post("/api/v1/admin/users", json={**body, "email": email(), "password": "short"}).status_code == 422

    login = TestClient(app).post("/api/v1/auth/login", json={"email": addr, "password": "longenough"}).json()
    new_admin = bearer(login["token"])
    assert new_admin.get("/api/v1/admin/overview").status_code == 200

    # admins can't edit accounts; super admin resets password -> old sessions end
    assert admin.patch(f"/api/v1/admin/users/{uid}", json={"password": "newpassword1"}).status_code == 403
    new_addr = email()
    res = boss.patch(f"/api/v1/admin/users/{uid}", json={"email": new_addr, "password": "newpassword1"})
    assert res.status_code == 200 and res.json()["email"] == new_addr
    assert new_admin.get("/api/v1/auth/me").status_code == 401
    ok = TestClient(app).post("/api/v1/auth/login", json={"email": new_addr, "password": "newpassword1"})
    assert ok.status_code == 200
    assert boss.patch(f"/api/v1/admin/users/{boss_id}", json={"password": "whatever123"}).status_code == 400
    actions = [r["action"] for r in boss.get("/api/v1/admin/audit", params={"limit": 20}).json()["items"]]
    assert "user.create" in actions and "user.update" in actions

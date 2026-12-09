"""Accounts: guest tokens, data isolation, register/login, link codes, delete my data, daily limit."""

import uuid

from fastapi.testclient import TestClient

from app.auth import limits
from app.core.config import settings
from app.core.dependencies import get_evaluation_pipeline
from app.main import app
from tests.helpers import guest_client
from tests.unit.test_storage import FakePipeline


def email() -> str:
    return f"user-{uuid.uuid4().hex[:8]}@example.com"


def with_bearer(token: str) -> TestClient:
    return TestClient(app, headers={"Authorization": f"Bearer {token}"})


def setup_function():
    app.dependency_overrides[get_evaluation_pipeline] = lambda: FakePipeline()
    limits.reset_limits()


def teardown_function():
    app.dependency_overrides.clear()


def test_requests_without_token_are_rejected():
    c = TestClient(app)
    assert c.get("/api/v1/traces").status_code == 401
    assert c.post("/api/v1/evaluate", json={"prompt": "p", "response": "r"}).status_code == 401
    assert with_bearer("vrl_not-a-real-token").get("/api/v1/stats").status_code == 401


def test_guests_only_see_their_own_data():
    a, b = guest_client(), guest_client()
    tid = a.post("/api/v1/evaluate", json={"prompt": "p", "response": "Earth has two moons."}).json()["meta"]["trace_id"]
    a.post("/api/v1/policies", json={"name": "A only", "category": "custom", "rules": ["x"], "action": "flag"})

    assert a.get("/api/v1/traces").json()["total"] == 1
    assert b.get("/api/v1/traces").json()["total"] == 0
    assert b.get(f"/api/v1/traces/{tid}").status_code == 404
    assert b.delete(f"/api/v1/traces/{tid}").status_code == 404
    assert b.get("/api/v1/stats").json()["totals"]["traces"] == 0
    assert b.get("/api/v1/policies").json() == []
    assert a.get("/api/v1/auth/me").json()["kind"] == "guest"


def test_register_turns_guest_into_account_and_keeps_data():
    g = guest_client()
    g.post("/api/v1/evaluate", json={"prompt": "p", "response": "r"})
    addr = email()
    res = g.post("/api/v1/auth/register", json={"name": "Test User", "email": addr, "password": "correct-horse"})
    assert res.status_code == 201
    acct = with_bearer(res.json()["token"])
    me = acct.get("/api/v1/auth/me").json()
    assert (me["id"], me["kind"], me["email"], me["role"]) == (res.json()["user"]["id"], "registered", addr, "user")
    assert acct.get("/api/v1/traces").json()["total"] == 1


def test_register_validation_and_duplicates():
    c = TestClient(app)
    assert c.post("/api/v1/auth/register", json={"name": "Test User", "email": "nope", "password": "longenough"}).status_code == 422
    assert c.post("/api/v1/auth/register", json={"name": "Test User", "email": email(), "password": "short"}).status_code == 422
    addr = email()
    assert c.post("/api/v1/auth/register", json={"name": "Test User", "email": addr, "password": "longenough"}).status_code == 201
    assert c.post("/api/v1/auth/register", json={"name": "Test User", "email": addr, "password": "longenough"}).status_code == 409


def test_login_moves_guest_data_into_account_and_retires_guest_token():
    addr = email()
    TestClient(app).post("/api/v1/auth/register", json={"name": "Test User", "email": addr, "password": "longenough"})

    g = guest_client()
    guest_token = g.headers["Authorization"].split()[1]
    g.post("/api/v1/evaluate", json={"prompt": "p", "response": "from the guest"})

    assert g.post("/api/v1/auth/login", json={"email": addr, "password": "wrong-pass"}).status_code == 401
    res = g.post("/api/v1/auth/login", json={"email": addr.upper(), "password": "longenough"})
    assert res.status_code == 200
    acct = with_bearer(res.json()["token"])
    assert acct.get("/api/v1/traces", params={"q": "from the guest"}).json()["total"] == 1
    assert with_bearer(guest_token).get("/api/v1/traces").status_code == 401


def test_link_code_opens_dashboard_as_same_user_once():
    ext = guest_client()
    ext.post("/api/v1/evaluate", json={"prompt": "p", "response": "r"})
    code = ext.post("/api/v1/auth/link-code").json()["code"]

    res = TestClient(app).post("/api/v1/auth/link-code/redeem", json={"code": code})
    assert res.status_code == 200
    dash = with_bearer(res.json()["token"])
    assert dash.get("/api/v1/traces").json()["total"] == 1
    assert TestClient(app).post("/api/v1/auth/link-code/redeem", json={"code": code}).status_code == 400


def test_logout_revokes_token():
    g = guest_client()
    assert g.post("/api/v1/auth/logout").status_code == 204
    assert g.get("/api/v1/auth/me").status_code == 401


def test_delete_my_data():
    g = guest_client()
    g.post("/api/v1/evaluate", json={"prompt": "p", "response": "r"})
    g.post("/api/v1/policies", json={"name": "x", "category": "custom", "rules": ["x"], "action": "flag"})
    assert g.delete("/api/v1/me/data").json() == {"deleted_checks": 1, "deleted_policies": 1}
    assert g.get("/api/v1/traces").json()["total"] == 0


def test_daily_limit(monkeypatch):
    monkeypatch.setattr(settings, "daily_check_limit", 2)
    g = guest_client()
    assert g.post("/api/v1/evaluate", json={"prompt": "p", "response": "r"}).status_code == 200
    assert g.post("/api/v1/evaluate", json={"prompt": "p", "response": "r"}).status_code == 200
    res = g.post("/api/v1/evaluate", json={"prompt": "p", "response": "r"})
    assert res.status_code == 429 and res.json()["error"]["code"] == "DAILY_LIMIT"
    assert guest_client().post("/api/v1/evaluate", json={"prompt": "p", "response": "r"}).status_code == 200


def test_logout_all_signs_out_every_device():
    addr = f"all-{uuid.uuid4().hex[:8]}@example.com"
    a = guest_client()
    a.headers["Authorization"] = "Bearer " + a.post("/api/v1/auth/register", json={"name": "All", "email": addr, "password": "correct-horse"}).json()["token"]
    b = TestClient(app)
    b.headers["Authorization"] = "Bearer " + b.post("/api/v1/auth/login", json={"email": addr, "password": "correct-horse"}).json()["token"]
    code = a.post("/api/v1/auth/link-code").json()["code"]
    c = TestClient(app)
    c.headers["Authorization"] = "Bearer " + c.post("/api/v1/auth/link-code/redeem", json={"code": code}).json()["token"]
    assert a.post("/api/v1/auth/logout-all").json()["signed_out_devices"] == 3
    for cl in (a, b, c):
        assert cl.get("/api/v1/auth/me").status_code == 401

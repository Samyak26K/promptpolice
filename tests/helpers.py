from fastapi.testclient import TestClient

from app.main import app


def guest_client() -> TestClient:
    """A TestClient signed in as a brand-new guest user."""
    raw = TestClient(app)
    token = raw.post("/api/v1/auth/guest", json={"label": "test"}).json()["token"]
    return TestClient(app, headers={"Authorization": f"Bearer {token}"})

"""Adjustable built-in rules: validation, defaults, API, and their effect on checks."""

import pytest

from app.core.dependencies import get_evaluation_pipeline
from app.main import app
from app.services import builtin_rules as br
from tests.helpers import guest_client
from tests.unit.test_storage import fake_result


def test_defaults_when_nothing_saved():
    groups = {g["id"]: g for g in br.effective(None)}
    assert set(groups) == {"personal", "secrets", "medical"}
    assert groups["personal"]["action"] == "block" and groups["medical"]["action"] == "warn"
    assert all(i["enabled"] for g in groups.values() for i in g["items"])
    assert not any(g["customized"] for g in groups.values())


def test_clean_keeps_only_differences_and_validates():
    cleaned = br.clean({
        "personal": {"enabled": True, "action": "block", "off": ["email", "nope"], "extra": [" employee  id ", "Employee ID", ""]},
        "medical": {"enabled": False, "action": "warn"},
        "secrets": {"enabled": True, "action": "block"},  # same as default -> dropped
    })
    assert cleaned == {"personal": {"off": ["email"], "extra": ["employee id"]}, "medical": {"enabled": False}}
    with pytest.raises(ValueError):
        br.clean({"personal": {"action": "delete"}})
    with pytest.raises(ValueError):
        br.clean({"made_up": {}})
    with pytest.raises(ValueError):
        br.clean({"secrets": {"extra": ["x" * 81]}})


def test_pii_ignored_and_extra_policies():
    assert br.pii_ignored({}) == set()
    assert br.pii_ignored({"personal": {"off": ["email", "aadhaar"]}}) == {"email"}
    assert br.pii_ignored({"personal": {"enabled": False}}) == {"email", "phone", "credit_card", "ssn"}
    pols = br.extra_policies({"secrets": {"action": "warn", "extra": ["project atlas"]}, "medical": {"enabled": False, "extra": ["x"]}})
    assert pols == [{"name": "Secrets (your words)", "category": "custom", "rules": [r"project\ atlas"], "action": "warn"}]


def test_api_save_reset_and_isolation():
    a, b = guest_client(), guest_client()
    assert a.get("/api/v1/builtin-rules").json()["groups"][0]["customized"] is False
    res = a.put("/api/v1/builtin-rules", json={"personal": {"action": "warn", "off": ["phone"]}})
    assert res.status_code == 200
    personal = res.json()["groups"][0]
    assert personal["action"] == "warn" and personal["customized"]
    assert [i["enabled"] for i in personal["items"] if i["id"] == "phone"] == [False]
    assert b.get("/api/v1/builtin-rules").json()["groups"][0]["customized"] is False  # other users unaffected
    assert a.put("/api/v1/builtin-rules", json={"personal": {"action": "explode"}}).status_code == 422
    assert a.delete("/api/v1/builtin-rules").json()["groups"][0]["customized"] is False


class CapturingPipeline:
    def __init__(self):
        self.kwargs = {}

    async def evaluate(self, prompt, response, request_id, policies=None, **kwargs):
        self.kwargs = {"policies": list(policies or []), **kwargs}
        return fake_result(request_id, policies=policies)


def test_evaluate_uses_adjustments():
    pipe = CapturingPipeline()
    app.dependency_overrides[get_evaluation_pipeline] = lambda: pipe
    try:
        c = guest_client()
        c.post("/api/v1/evaluate", json={"prompt": "p", "response": "r", "store": False})
        assert "pii_ignore" not in pipe.kwargs  # defaults: nothing ignored
        c.put("/api/v1/builtin-rules", json={"personal": {"off": ["email"]}, "secrets": {"extra": ["bluebird"]}})
        c.post("/api/v1/evaluate", json={"prompt": "p", "response": "r", "store": False})
        assert pipe.kwargs["pii_ignore"] == {"email"}
        assert any(p.name == "Secrets (your words)" and p.rules == ["bluebird"] for p in pipe.kwargs["policies"])
    finally:
        app.dependency_overrides.pop(get_evaluation_pipeline, None)

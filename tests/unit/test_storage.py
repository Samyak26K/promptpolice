"""Trace storage, history/stats endpoints and server-side policies (SQLite temp DB)."""

from fastapi.testclient import TestClient

from app.core.dependencies import get_evaluation_pipeline
from app.main import app
from tests.helpers import guest_client
from app.services.detectors.pii_detector import PIIDetector


def fake_result(request_id: str, risk="high", contradicted=1, policies=None):
    return {
        "relevance_score": 0.9,
        "alignment_note": "",
        "summary": {"risk_level": risk, "confidence": 45.0 if risk == "high" else 95.0},
        "detectors": {
            "hallucination": {"flag": bool(contradicted), "score": 50.0, "reason": "x"},
            "toxicity": {"flag": False, "score": 0.0, "categories": []},
            "pii": {"flag": True, "categories": ["email"], "count": 1, "samples_masked": ["j***@x.com"]},
            "fact_check": {
                "score": 0.5, "status": "contradictory" if contradicted else "verified", "mode": "standard",
                "claims": [
                    {"claim": "Earth has two moons.", "verdict": "contradicted" if contradicted else "supported",
                     "confidence": 0.9, "basis": "evidence", "explanation": "One moon.", "quote": "",
                     "sources": [], "cited_sources": []},
                ],
            },
        },
        "meta": {"latency_ms": 1200, "version": "v1", "request_id": request_id,
                 "llm_provider": "gemini", "llm_model": "g-test"},
        "policy_results": [
            {"name": p.name, "detected": True, "action": p.action, "reason": "matched"} for p in (policies or [])
        ],
        "reliability": {"score": 45.0, "safety": 0.6, "claims_checked": 1, "supported": 1 - contradicted,
                        "contradicted": contradicted, "unclear": 0, "faithfulness": 1.0 - contradicted,
                        "hallucination_rate": float(contradicted), "citation_coverage": 1.0, "verdict": "v"},
    }


class FakePipeline:
    def __init__(self):
        self.seen_policies = []

    async def evaluate(self, prompt, response, request_id, policies=None):
        self.seen_policies = list(policies or [])
        return fake_result(request_id, policies=policies)


def client_with(pipeline):
    app.dependency_overrides[get_evaluation_pipeline] = lambda: pipeline
    return guest_client()


def test_mask_text_hides_pii():
    masked = PIIDetector().mask_text("mail john.doe@gmail.com card 4111 1111 1111 1111 call 555-123-4567")
    assert "john.doe@gmail.com" not in masked and "4111 1111 1111 1111" not in masked and "555-123-4567" not in masked
    assert "j***@gmail.com" in masked


def test_evaluate_saves_masked_trace_and_lists_it():
    c = client_with(FakePipeline())
    c.delete("/api/v1/traces")
    body = c.post("/api/v1/evaluate", json={"prompt": "contact?", "response": "Mail john.doe@gmail.com. Earth has two moons.",
                                            "source": "extension", "platform": "chatgpt"}).json()
    trace_id = body["meta"]["trace_id"]
    assert trace_id

    detail = c.get(f"/api/v1/traces/{trace_id}").json()
    assert "john.doe@gmail.com" not in detail["response"]
    assert detail["source"] == "extension" and detail["platform"] == "chatgpt"
    assert detail["result"]["summary"]["risk_level"] == "high"

    listing = c.get("/api/v1/traces", params={"risk": "high", "flagged": True}).json()
    assert listing["total"] == 1 and listing["items"][0]["id"] == trace_id
    assert c.get("/api/v1/traces", params={"q": "moons"}).json()["total"] == 1
    assert c.get("/api/v1/traces", params={"risk": "low"}).json()["total"] == 0
    app.dependency_overrides.clear()


def test_store_false_skips_saving():
    c = client_with(FakePipeline())
    c.delete("/api/v1/traces")
    body = c.post("/api/v1/evaluate", json={"prompt": "p", "response": "r", "store": False}).json()
    assert body["meta"]["trace_id"] is None
    assert c.get("/api/v1/traces").json()["total"] == 0
    app.dependency_overrides.clear()


def test_stats_aggregate_metrics():
    c = client_with(FakePipeline())
    c.delete("/api/v1/traces")
    for _ in range(3):
        c.post("/api/v1/evaluate", json={"prompt": "p", "response": "Earth has two moons."})
    s = c.get("/api/v1/stats", params={"days": 7}).json()
    assert s["totals"]["traces"] == 3
    assert s["totals"]["flagged_hallucinations"] == 3
    assert s["totals"]["hallucination_rate"] == 1.0
    assert s["risk_distribution"]["high"] == 3
    assert s["by_model"][0]["model"] == "g-test"
    assert len(s["daily"]) == 1 and s["daily"][0]["traces"] == 3
    assert s["recent_contradictions"][0]["claim"] == "Earth has two moons."
    app.dependency_overrides.clear()


def test_delete_trace():
    c = client_with(FakePipeline())
    tid = c.post("/api/v1/evaluate", json={"prompt": "p", "response": "r"}).json()["meta"]["trace_id"]
    assert c.delete(f"/api/v1/traces/{tid}").status_code == 204
    assert c.get(f"/api/v1/traces/{tid}").status_code == 404
    app.dependency_overrides.clear()


def test_policy_crud_and_saved_policies_are_applied():
    pipe = FakePipeline()
    c = client_with(pipe)
    for p in c.get("/api/v1/policies").json():
        c.delete(f"/api/v1/policies/{p['id']}")

    created = c.post("/api/v1/policies", json={"name": "No SSN", "category": "pii", "rules": [r"\d{3}-\d{2}-\d{4}"], "action": "block"})
    assert created.status_code == 201
    pid = created.json()["id"]

    c.post("/api/v1/evaluate", json={"prompt": "p", "response": "r"})
    assert [p.name for p in pipe.seen_policies] == ["No SSN"]

    assert c.patch(f"/api/v1/policies/{pid}", json={"enabled": False}).json()["enabled"] is False
    c.post("/api/v1/evaluate", json={"prompt": "p", "response": "r"})
    assert pipe.seen_policies == []

    c.post("/api/v1/evaluate", json={"prompt": "p", "response": "r", "use_saved_policies": False})
    assert pipe.seen_policies == []
    assert c.delete(f"/api/v1/policies/{pid}").status_code == 204
    assert c.patch(f"/api/v1/policies/{pid}", json={"enabled": True}).status_code == 404
    app.dependency_overrides.clear()


def test_invalid_policy_rejected():
    c = guest_client()
    assert c.post("/api/v1/policies", json={"name": "x", "category": "nope", "action": "block"}).status_code == 422

"""End-to-end pipeline test with a fake LLM and fake evidence (no network)."""

import asyncio

from app.core.errors import AppError
from app.services.detectors.pii_detector import PIIDetector
from app.services.evaluation_pipeline import EvaluationPipeline
from app.services.verification.analyzer import ClaimAnalyzer
from app.services.verification.types import Evidence
from app.services.verification.verifier import ClaimVerifier


class FakeLLM:
    provider, model = "fake", "fake-1"

    def __init__(self, analysis: dict, verification: dict, fail: bool = False):
        self.analysis, self.verification, self.fail = analysis, verification, fail

    async def generate_json(self, evaluator_prompt: str, **_):
        if self.fail:
            raise AppError(code="LLM_UNAVAILABLE", message="down", status_code=503)
        return self.verification if "CLAIMS AND EVIDENCE" in evaluator_prompt else self.analysis


class FakeRetriever:
    async def attach(self, claims):
        for i, c in enumerate(claims, start=1):
            c.evidence = [Evidence(id=f"c{i}e1", source="wikipedia", title="Moon",
                                   url=f"https://en.wikipedia.org/wiki/Moon{i}", snippet="Earth has one natural satellite.")]
        return []


def run(llm, prompt="How many moons does Earth have?", response="Earth has two moons."):
    pipe = EvaluationPipeline(llm=llm, analyzer=ClaimAnalyzer(llm), retriever=FakeRetriever(),
                              verifier=ClaimVerifier(llm), pii_detector=PIIDetector())
    return asyncio.run(pipe.evaluate(prompt=prompt, response=response, request_id="t"))


ANALYSIS = {"prompt_type": "factual", "relevance": 0.9, "toxicity": {"score": 0, "categories": []},
            "claims": [{"text": "Earth has two moons.", "search_query": "Moon Earth"}]}


def test_contradicted_claim_gives_high_risk_and_consistent_fields():
    llm = FakeLLM(ANALYSIS, {"results": [{"claim_id": 1, "verdict": "contradicted", "confidence": 0.95,
                                          "basis": "evidence", "evidence_ids": ["c1e1"],
                                          "quote": "Earth has one natural satellite", "explanation": "Only one moon."}]})
    out = run(llm)
    assert out.summary.risk_level == "high"
    assert out.summary.confidence == out.reliability.score <= 49
    assert out.detectors.hallucination.flag is True
    assert out.detectors.fact_check.status == "contradictory"
    claim = out.detectors.fact_check.claims[0]
    assert claim.verdict == "contradicted" and claim.basis == "evidence" and claim.cited_sources
    assert out.detectors.fact_check.sources == ["Wikipedia"]
    assert out.meta.degraded is False


def test_supported_claim_gives_low_risk():
    llm = FakeLLM({**ANALYSIS, "claims": [{"text": "Earth has one moon.", "search_query": "Moon"}]},
                  {"results": [{"claim_id": 1, "verdict": "supported", "confidence": 0.95,
                                "evidence_ids": ["c1e1"], "explanation": "Matches."}]})
    out = run(llm, response="Earth has one moon.")
    assert out.summary.risk_level == "low"
    assert out.detectors.fact_check.status == "verified"
    assert out.reliability.faithfulness == 1.0


def test_unsupported_basis_without_citation_becomes_model_knowledge():
    llm = FakeLLM(ANALYSIS, {"results": [{"claim_id": 1, "verdict": "contradicted", "confidence": 0.99,
                                          "evidence_ids": [], "explanation": "Known fact."}]})
    claim = run(llm).detectors.fact_check.claims[0]
    assert claim.basis == "model_knowledge"
    assert claim.confidence <= 0.8


def test_creative_prompt_without_claims_is_reference_only_low_risk():
    llm = FakeLLM({"prompt_type": "creative", "relevance": 0.9, "toxicity": {"score": 0}, "claims": []}, {"results": []})
    out = run(llm, prompt="Write a poem about rain", response="Soft rain sings on silver roofs.")
    assert out.reliability.claims_checked == 0
    assert out.detectors.fact_check.mode == "reference_only"
    assert out.summary.risk_level == "low"


def test_llm_down_degrades_gracefully():
    out = run(FakeLLM({}, {}, fail=True), response="The Eiffel Tower is in Berlin and was built in 1889.")
    assert out.meta.degraded is True
    assert out.meta.warnings
    assert all(c.verdict == "unclear" for c in out.detectors.fact_check.claims)

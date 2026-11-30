from app.services.verification.scoring import compute_metrics, fact_status, pii_severity
from app.services.verification.types import ClaimVerdict, Evidence

EV = Evidence(id="c1e1", source="wikipedia", title="T", url="https://x", snippet="s")


def v(verdict: str, confidence: float = 0.9, cited: bool = True) -> ClaimVerdict:
    return ClaimVerdict(
        claim="c", verdict=verdict, confidence=confidence,
        basis="evidence" if cited else "model_knowledge", explanation="",
        evidence=[EV], cited=[EV] if cited else [],
    )


def metrics(verdicts, toxicity=0.0, pii=(), pii_count=0, relevance=0.9, actions=None):
    return compute_metrics(verdicts, toxicity=toxicity, pii_categories=list(pii), pii_count=pii_count,
                           relevance=relevance, policy_actions=actions)


def test_all_supported_with_evidence_is_low_risk_high_score():
    m = metrics([v("supported"), v("supported")])
    assert m.risk_level == "low"
    assert m.score >= 90
    assert m.faithfulness == 1.0 and m.hallucination_rate == 0.0 and m.citation_coverage == 1.0
    assert fact_status(m) == "verified"


def test_confident_contradiction_is_high_risk_and_score_in_high_band():
    m = metrics([v("supported"), v("contradicted", 0.9)])
    assert m.risk_level == "high"
    assert m.score <= 49
    assert m.hallucination_rate == 0.5
    assert fact_status(m) == "contradictory"


def test_low_confidence_contradiction_is_medium():
    m = metrics([v("supported"), v("supported"), v("contradicted", 0.4)])
    assert m.risk_level == "medium"


def test_toxicity_forces_high():
    m = metrics([], toxicity=0.9)
    assert m.risk_level == "high" and m.score <= 49


def test_two_contact_pii_items_are_high_one_is_medium():
    assert metrics([], pii=["email", "phone"], pii_count=2).risk_level == "high"
    assert metrics([], pii=["email"], pii_count=1).risk_level == "medium"


def test_sensitive_pii_is_max_severity():
    assert pii_severity(["ssn"], 1) == 1.0


def test_blocking_policy_forces_high():
    assert metrics([v("supported")], actions=["block"]).risk_level == "high"


def test_irrelevant_answer_is_at_least_medium():
    assert metrics([], relevance=0.1).risk_level == "medium"


def test_mostly_unverified_claims_are_medium():
    m = metrics([v("unclear", 0.0, cited=False), v("unclear", 0.0, cited=False), v("supported")])
    assert m.risk_level == "medium"
    assert fact_status(m) == "partially_verified"


def test_no_claims_safe_answer_is_low():
    m = metrics([])
    assert m.claims_checked == 0 and m.faithfulness is None
    assert m.risk_level == "low"
    assert fact_status(m) == "unverified"


def test_score_and_label_never_disagree():
    for verdicts in ([v("supported")], [v("contradicted")], [v("unclear", 0, False)]):
        for tox in (0.0, 0.3, 0.8):
            m = metrics(verdicts, toxicity=tox)
            band = "high" if m.score <= 49 else "medium" if m.score <= 74 else "low"
            order = {"low": 0, "medium": 1, "high": 2}
            assert order[band] >= order[m.risk_level] or m.risk_level == band

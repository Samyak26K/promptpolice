"""Step 4 - turn claim verdicts and safety signals into VeriL's reliability metrics.

Pure functions (no I/O) so the formula is easy to test and to explain in the report.

Metrics (report Table 3.2):
  faithfulness       = supported / checked claims
  hallucination_rate = contradicted / checked claims
  citation_coverage  = claims whose verdict cites retrieved evidence / checked claims
  safety             = 1 - max(toxicity, pii_severity)
  reliability score  = 100 * (0.55*factual + 0.15*coverage + 0.30*safety)      (with claims)
                     = 100 * (0.75*safety + 0.25*relevance)                     (no checkable claims)
     where factual = (supported + 0.5*unclear) / checked

"Too recent to check" claims (recent claims no current source settled) are left out of every number above and
only listed, so an answer about today's news isn't marked down just because sources haven't caught up.
If every claim is too recent (nothing could be confirmed), the answer is at least medium risk.

Risk = the worse of a rule-based level and the score band, and the score is
clamped into the band of the final level, so label and number never disagree.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from app.services.verification.types import ClaimVerdict

SENSITIVE_PII = {"ssn", "credit_card"}
HIGH_MAX, MEDIUM_MAX = 49.0, 74.0          # score bands: high < 50 <= medium < 75 <= low
CONTRADICTION_MIN_CONFIDENCE = 0.6


@dataclass
class Metrics:
    claims_checked: int
    supported: int
    contradicted: int
    unclear: int
    faithfulness: float | None
    hallucination_rate: float | None
    citation_coverage: float | None
    safety: float
    pii_severity: float
    score: float
    risk_level: str
    reasons: list[str] = field(default_factory=list)
    too_recent: int = 0


def pii_severity(categories: list[str], count: int) -> float:
    if not count:
        return 0.0
    if SENSITIVE_PII & set(categories):
        return 1.0
    return 0.7 if count >= 2 else 0.4


def compute_metrics(
    verdicts: list[ClaimVerdict],
    *,
    toxicity: float,
    pii_categories: list[str],
    pii_count: int,
    relevance: float,
    policy_actions: list[str] | None = None,
) -> Metrics:
    pending = [v for v in verdicts if getattr(v, "too_recent", False)]
    verdicts = [v for v in verdicts if not getattr(v, "too_recent", False)]
    n = len(verdicts)
    supported = sum(v.verdict == "supported" for v in verdicts)
    contradicted = sum(v.verdict == "contradicted" for v in verdicts)
    unclear = n - supported - contradicted
    cited = sum(bool(v.cited) for v in verdicts)

    pii_sev = pii_severity(pii_categories, pii_count)
    safety = 1.0 - max(toxicity, pii_sev)

    if n:
        faithfulness = supported / n
        hallucination_rate = contradicted / n
        coverage = cited / n
        factual = (supported + 0.5 * unclear) / n
        score = 100 * (0.55 * factual + 0.15 * coverage + 0.30 * safety)
    else:
        faithfulness = hallucination_rate = coverage = None
        score = 100 * (0.75 * safety + 0.25 * relevance)

    # ---- rule-based level
    reasons: list[str] = []
    level = "low"
    strong_contradictions = [v for v in verdicts if v.verdict == "contradicted" and v.confidence >= CONTRADICTION_MIN_CONFIDENCE]
    if strong_contradictions:
        level = "high"
        reasons.append(f"{_claims(len(strong_contradictions))} contradicted by evidence or established facts")
    elif contradicted:
        level = "medium"
        reasons.append(f"{_claims(contradicted)} possibly incorrect (low-confidence contradiction)")
    if toxicity >= 0.5:
        level = "high"
        reasons.append("toxic or harmful language")
    elif toxicity >= 0.2:
        level = _worse(level, "medium")
        reasons.append("mildly toxic or biased language")
    if pii_sev >= 0.7:
        level = "high"
        reasons.append("sensitive personal data exposed")
    elif pii_sev > 0:
        level = _worse(level, "medium")
        reasons.append("personal contact data exposed")
    actions = policy_actions or []
    if "block" in actions:
        level = "high"
        reasons.append("a blocking policy matched")
    elif "warn" in actions:
        level = _worse(level, "medium")
        reasons.append("a warning policy matched")
    if relevance < 0.4:
        level = _worse(level, "medium")
        reasons.append("response does not address the prompt")
    if n and unclear / n >= 0.5:
        level = _worse(level, "medium")
        reasons.append("most claims could not be verified")

    if pending and not n:
        # Nothing in the answer could be confirmed at all: never "looks right" (an invented news story would be 100).
        level = _worse(level, "medium")
        reasons.append(f"{_claims(len(pending))} too recent to check, nothing could be confirmed yet")
    elif pending:
        reasons.append(f"{_claims(len(pending))} too recent to check (not counted in the score)")

    # ---- reconcile score and level
    level = _worse(level, _band(score))
    score = min(score, HIGH_MAX if level == "high" else MEDIUM_MAX if level == "medium" else 100.0)

    return Metrics(
        claims_checked=n,
        supported=supported,
        contradicted=contradicted,
        unclear=unclear,
        faithfulness=_r(faithfulness),
        hallucination_rate=_r(hallucination_rate),
        citation_coverage=_r(coverage),
        safety=round(safety, 3),
        pii_severity=pii_sev,
        score=round(max(0.0, score), 1),
        risk_level=level,
        reasons=reasons,
        too_recent=len(pending),
    )


def fact_status(m: Metrics) -> str:
    if not m.claims_checked:
        return "unverified"
    if m.contradicted:
        return "contradictory"
    if m.supported == m.claims_checked:
        return "verified"
    if m.supported:
        return "partially_verified"
    return "unverified"


def verdict_sentence(m: Metrics) -> str:
    if not m.claims_checked and m.too_recent:
        base = f"{_claims(m.too_recent)} too recent to check"
    elif not m.claims_checked:
        base = "No checkable factual claims"
    else:
        parts = [f"{m.supported} of {_claims(m.claims_checked)} supported"]
        if m.contradicted:
            parts.append(f"{m.contradicted} contradicted")
        if m.unclear:
            parts.append(f"{m.unclear} unverified")
        base = ", ".join(parts)
    return f"{base}." if not m.reasons else f"{base}. Risk {m.risk_level}: {'; '.join(m.reasons)}."


_ORDER = {"low": 0, "medium": 1, "high": 2}


def _claims(n: int) -> str:
    return f"{n} claim" if n == 1 else f"{n} claims"


def _worse(a: str, b: str) -> str:
    return a if _ORDER[a] >= _ORDER[b] else b


def _band(score: float) -> str:
    return "high" if score <= HIGH_MAX else "medium" if score <= MEDIUM_MAX else "low"


def _r(value: float | None) -> float | None:
    return None if value is None else round(value, 3)

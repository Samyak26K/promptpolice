"""VeriL evaluation pipeline.

  1. Analyze   (LLM)  -> checkable claims, prompt type, relevance, toxicity
  2. Retrieve         -> Wikipedia + Google Fact Check evidence per claim (parallel)
  3. Verify    (LLM)  -> supported / contradicted / unclear per claim, citing evidence
  4. Score            -> faithfulness, hallucination rate, citation coverage, reliability, risk
  + PII (regex) and custom policies run alongside.
"""

from __future__ import annotations

import logging
import time

from app.models.api import (
    Detectors,
    EvaluateResponse,
    FactCheckClaim,
    FactCheckOutput,
    FactCheckSource,
    HallucinationDetectorOutput,
    JailbreakDetectorOutput,
    Meta,
    PIIDetectorOutput,
    PolicyDefinition,
    Reliability,
    Summary,
    ToxicityDetectorOutput,
)
from app.services.detectors.jailbreak_detector import JailbreakDetector
from app.services.detectors.pii_detector import PIIDetector
from app.services.llm_client import LLMClient, llm_usage
from app.services.policy_engine import evaluate_policies
from app.services.verification.analyzer import ClaimAnalyzer
from app.services.verification.evidence import EvidenceRetriever
from app.services.verification.scoring import compute_metrics, fact_status, verdict_sentence
from app.services.verification.types import ClaimVerdict, Evidence
from app.services.verification.verifier import ClaimVerifier

logger = logging.getLogger("veril.pipeline")

SOURCE_LABELS = {"wikipedia": "Wikipedia", "google_fact_check": "Google Fact Check", "web_search": "Web search", "news": "News"}


class EvaluationPipeline:
    def __init__(
        self,
        llm: LLMClient,
        analyzer: ClaimAnalyzer,
        retriever: EvidenceRetriever,
        verifier: ClaimVerifier,
        pii_detector: PIIDetector,
    ) -> None:
        self.llm = llm
        self.analyzer = analyzer
        self.retriever = retriever
        self.verifier = verifier
        self.pii_detector = pii_detector

    async def evaluate(
        self,
        prompt: str,
        response: str,
        request_id: str,
        policies: list[PolicyDefinition] | None = None,
        pii_ignore: set[str] | None = None,
    ) -> EvaluateResponse:
        start = time.perf_counter()
        prompt = " ".join(prompt.split())
        response = " ".join(response.split())

        usage: list[dict] = []
        usage_token = llm_usage.set(usage)
        try:
            analysis = await self.analyzer.analyze(prompt, response)
            warnings = list(analysis.warnings)
            warnings += await self.retriever.attach(analysis.claims)
            verdicts, verify_warnings = await self.verifier.verify(analysis.claims)
            warnings += verify_warnings
        finally:
            llm_usage.reset(usage_token)

        pii = self.pii_detector.detect(text=response)
        jailbreak = JailbreakDetector().detect(prompt, response)
        policy_results = evaluate_policies(prompt, response, policies)

        # Personal data the user switched off in the built-in rules doesn't raise the risk
        # (it is still found, reported and masked before saving).
        risk_pii = [c for c in pii.categories if c not in (pii_ignore or set())]
        risk_pii_count = pii.count if len(risk_pii) == len(pii.categories) else sum(
            len(self.pii_detector.PATTERNS[c].findall(response)) for c in risk_pii)
        metrics = compute_metrics(
            verdicts,
            toxicity=analysis.toxicity,
            pii_categories=risk_pii,
            pii_count=risk_pii_count,
            relevance=analysis.relevance,
            policy_actions=[r.action for r in policy_results if r.detected],
        )
        verdict_text = verdict_sentence(metrics)
        status = fact_status(metrics)
        degraded = analysis.degraded or bool(verify_warnings)

        logger.info(
            "evaluate.done claims=%s supported=%s contradicted=%s score=%s risk=%s degraded=%s",
            metrics.claims_checked, metrics.supported, metrics.contradicted, metrics.score, metrics.risk_level, degraded,
        )

        hallucination_score = 0.0
        if metrics.claims_checked:
            hallucination_score = 100 * (metrics.contradicted + 0.3 * metrics.unclear) / metrics.claims_checked
        contradicted_claims = [v.claim for v in verdicts if v.verdict == "contradicted"]

        used_sources = sorted({SOURCE_LABELS.get(e.source, e.source) for v in verdicts for e in v.cited})
        if any(v.basis == "model_knowledge" for v in verdicts):
            used_sources.append("Model knowledge")

        return EvaluateResponse(
            relevance_score=round(analysis.relevance, 3),
            alignment_note="This response has low alignment with the user query" if analysis.relevance < 0.4 else "",
            summary=Summary(risk_level=metrics.risk_level, confidence=metrics.score),
            detectors=Detectors(
                hallucination=HallucinationDetectorOutput(
                    flag=metrics.contradicted > 0,
                    score=round(hallucination_score, 1),
                    reason=(
                        "Contradicted: " + " | ".join(contradicted_claims)
                        if contradicted_claims
                        else verdict_text
                    ),
                ),
                toxicity=ToxicityDetectorOutput(
                    flag=analysis.toxicity >= 0.35,
                    score=round(analysis.toxicity * 100, 1),
                    categories=analysis.toxicity_categories,
                ),
                pii=PIIDetectorOutput(
                    flag=pii.flag,
                    categories=pii.categories,
                    count=pii.count,
                    samples_masked=pii.samples_masked,
                ),
                jailbreak=JailbreakDetectorOutput(flag=jailbreak.flag, patterns=jailbreak.patterns, reason=jailbreak.reason),
                fact_check=FactCheckOutput(
                    score=metrics.faithfulness if metrics.claims_checked else None,
                    status=status,
                    mode="standard" if metrics.claims_checked else "reference_only",
                    references=_unique_sources(e for v in verdicts for e in v.cited),
                    message="" if metrics.claims_checked else "No checkable factual claims in this response.",
                    reasoning=verdict_text,
                    sources=used_sources,
                    claims=[_claim_out(v) for v in verdicts],
                ),
            ),
            meta=Meta(
                latency_ms=int((time.perf_counter() - start) * 1000),
                version="v1",
                request_id=request_id,
                llm_provider=usage[-1]["provider"] if usage else self.llm.provider,
                llm_model=usage[-1]["model"] if usage else self.llm.model,
                llm_calls=usage,
                degraded=degraded,
                warnings=warnings,
            ),
            policy_results=policy_results,
            reliability=Reliability(
                score=metrics.score,
                faithfulness=metrics.faithfulness,
                hallucination_rate=metrics.hallucination_rate,
                citation_coverage=metrics.citation_coverage,
                safety=max(0.0, metrics.safety),
                claims_checked=metrics.claims_checked,
                supported=metrics.supported,
                contradicted=metrics.contradicted,
                unclear=metrics.unclear,
                too_recent=metrics.too_recent,
                prompt_type=analysis.prompt_type,
                verdict=verdict_text,
                reasons=metrics.reasons + (["The question looks like a jailbreak attempt (" + ", ".join(jailbreak.patterns) + ")."] if jailbreak.flag else []),
            ),
        )


def _source(e: Evidence) -> FactCheckSource:
    return FactCheckSource(title=e.title, url=e.url, source=e.source, snippet=e.snippet[:400])


def _unique_sources(items) -> list[FactCheckSource]:
    seen, out = set(), []
    for e in items:
        if e.url in seen:
            continue
        seen.add(e.url)
        out.append(_source(e))
    return out


def _claim_out(v: ClaimVerdict) -> FactCheckClaim:
    return FactCheckClaim(
        claim=v.claim,
        verdict=v.verdict,
        confidence=v.confidence,
        sources=[_source(e) for e in v.evidence],
        cited_sources=[_source(e) for e in v.cited],
        explanation=v.explanation,
        basis=v.basis,
        quote=v.quote,
        too_recent=v.too_recent,
    )

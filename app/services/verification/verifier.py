"""Step 3 - one LLM call that judges every claim against its retrieved evidence."""

from __future__ import annotations

import logging

from app.core.errors import AppError
from app.services.llm_client import LLM_ERROR_CODES, LLMClient
from app.services.verification.types import Claim, ClaimVerdict

logger = logging.getLogger("veril.verifier")

SYSTEM = (
    "You are VeriL's fact verifier. You judge factual claims strictly against the evidence provided, "
    "falling back to well-established general knowledge only when the evidence is silent. Return strict JSON."
)

TEMPLATE = """Verify each claim. Evidence items are labelled with ids.

Return JSON: {{"results": [{{"claim_id": number, "verdict": "supported" | "contradicted" | "unverifiable",
  "confidence": number 0-1, "basis": "evidence" | "model_knowledge",
  "evidence_ids": [ids you relied on], "quote": "short exact quote from the evidence, or empty",
  "explanation": "one plain sentence"}}]}}

Rules:
- "supported": the evidence (or, if silent, well-established knowledge) confirms the claim.
- "contradicted": the evidence or well-established knowledge conflicts with any key part of the claim (wrong number, date, name, place, count...).
- "unverifiable": cannot be confirmed or refuted (too recent, too specific, opinion-like, or evidence unrelated).
- Evidence about a different subject that merely shares a name is irrelevant - ignore it.
- A fact-check review only counts if it reviews the same claim.
- Use basis "model_knowledge" when the decision did not come from the evidence; keep its confidence at most 0.8.
- confidence = how sure you are of the verdict.
- Return one result per claim, in order.

CLAIMS AND EVIDENCE:
{blocks}"""

VERDICT_MAP = {"supported": "supported", "contradicted": "contradicted", "unverifiable": "unclear", "unclear": "unclear"}


class ClaimVerifier:
    def __init__(self, llm: LLMClient) -> None:
        self.llm = llm

    async def verify(self, claims: list[Claim]) -> tuple[list[ClaimVerdict], list[str]]:
        if not claims:
            return [], []
        try:
            data = await self.llm.generate_json(TEMPLATE.format(blocks=self._blocks(claims)), system=SYSTEM)
        except AppError as exc:
            if exc.code not in LLM_ERROR_CODES:
                raise
            logger.warning("verifier.fallback code=%s", exc.code)
            return self._fallback(claims), [f"LLM unavailable ({exc.message}); claims left unverified."]
        return self._parse(claims, data), []

    @staticmethod
    def _blocks(claims: list[Claim]) -> str:
        parts = []
        for i, claim in enumerate(claims, start=1):
            lines = [f"CLAIM {i}: {claim.text}"]
            if claim.evidence:
                for ev in claim.evidence:
                    lines.append(f"  [{ev.id}] ({ev.source}) {ev.title}: {ev.snippet[:1200]}")
            else:
                lines.append("  (no evidence retrieved)")
            parts.append("\n".join(lines))
        return "\n\n".join(parts)

    def _parse(self, claims: list[Claim], data: dict) -> list[ClaimVerdict]:
        raw = data.get("results")
        if not isinstance(raw, list):
            raw = []
        by_id: dict[int, dict] = {}
        for pos, item in enumerate(raw, start=1):
            if not isinstance(item, dict):
                continue
            try:
                cid = int(item.get("claim_id", pos))
            except (TypeError, ValueError):
                cid = pos
            by_id.setdefault(cid, item)

        verdicts = []
        for i, claim in enumerate(claims, start=1):
            item = by_id.get(i)
            if item is None:
                verdicts.append(self._unverified(claim, "Verifier returned no result for this claim."))
                continue
            verdict = VERDICT_MAP.get(str(item.get("verdict", "")).lower(), "unclear")
            ids = {str(x) for x in (item.get("evidence_ids") or [])}
            cited = [ev for ev in claim.evidence if ev.id in ids]
            confidence = _unit(item.get("confidence"), 0.5)
            # Basis is decided by what was actually cited, not by what the model says.
            if cited:
                basis = "evidence"
            elif verdict != "unclear":
                basis = "model_knowledge"
                confidence = min(confidence, 0.8)
            else:
                basis = "none"
            verdicts.append(
                ClaimVerdict(
                    claim=claim.text,
                    verdict=verdict,
                    confidence=round(confidence, 2),
                    basis=basis,
                    explanation=" ".join(str(item.get("explanation", "")).split())[:400] or "No explanation given.",
                    quote=" ".join(str(item.get("quote", "")).split())[:300],
                    evidence=claim.evidence,
                    cited=cited,
                )
            )
        return verdicts

    def _fallback(self, claims: list[Claim]) -> list[ClaimVerdict]:
        return [self._unverified(c, "Not verified: the language model was unavailable.") for c in claims]

    @staticmethod
    def _unverified(claim: Claim, why: str) -> ClaimVerdict:
        return ClaimVerdict(claim=claim.text, verdict="unclear", confidence=0.0, basis="none", explanation=why, evidence=claim.evidence)


def _unit(value, default: float) -> float:
    try:
        return max(0.0, min(1.0, float(value)))
    except (TypeError, ValueError):
        return default

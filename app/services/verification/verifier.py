"""Step 3 - one LLM call that judges every claim against its retrieved evidence."""

from __future__ import annotations

import logging
import re
from datetime import date

from app.core.errors import AppError
from app.services.llm_client import LLM_ERROR_CODES, LLMClient
from app.services.verification.types import Claim, ClaimVerdict

logger = logging.getLogger("veril.verifier")

SYSTEM = (
    "You are VeriL's fact verifier. You judge factual claims strictly against the evidence provided, "
    "falling back to well-established general knowledge only when the evidence is silent. Return strict JSON."
)

TEMPLATE = """Today's date is {today}. Verify each claim. Evidence items are labelled with ids.

Return JSON: {{"results": [{{"claim_id": number, "verdict": "supported" | "contradicted" | "unverifiable",
  "confidence": number 0-1, "basis": "evidence" | "model_knowledge",
  "evidence_ids": [ids you relied on], "quote": "short exact quote from the evidence, or empty",
  "explanation": "one plain sentence"}}]}}

Rules:
- "supported": the evidence (or, if silent, well-established knowledge) confirms the claim.
- "contradicted": the evidence or well-established knowledge conflicts with any key part of the claim (wrong number, date, name, place, count...).
- "unverifiable": cannot be confirmed or refuted (too recent, too specific, opinion-like, or evidence unrelated).
- Measured or estimated quantities (length, height, area, distance, population, speed, age of ancient things) often have
  several accepted values. If the claim's figure is within about 10% of the evidence, or the evidence itself says the
  figure is disputed / estimated / varies by source, use "unverifiable" with confidence at most 0.6 - not "contradicted".
  Only call such a figure "contradicted" when it is clearly far off (e.g. 2 moons vs 1, 300 km vs 6,650 km).
- Exact facts (dates, years, names, counts, places) are still "contradicted" when they differ at all.
- Evidence about a different subject that merely shares a name is irrelevant - ignore it.
- A fact-check review only counts if it reviews the same claim.
- Claims marked (RECENT) are about news or things that change. Judge them on the dated news / web evidence. Your own
  knowledge and encyclopedia text may be out of date for them: if only those disagree and no current source does,
  use "unverifiable", never "contradicted". News headlines that clearly report the claimed fact count as support.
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
            data = await self.llm.generate_json(TEMPLATE.format(blocks=self._blocks(claims), today=date.today().isoformat()), system=SYSTEM)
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
            lines = [f"CLAIM {i}{' (RECENT)' if claim.recent else ''}: {claim.text}"]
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
            explanation = " ".join(str(item.get("explanation", "")).split())[:400] or "No explanation given."
            quote = " ".join(str(item.get("quote", "")).split())[:300]
            # Safety net: a "wrong" measurement that is within 10% of the evidence is a disputed figure, not an error.
            if verdict == "contradicted" and _close_figure(claim.text, f"{quote} {explanation}"):
                verdict = "unclear"
                confidence = min(confidence, 0.6)
                explanation = f"Sources give different figures for this. {explanation}"[:400]
            # "Too recent to check": a recent claim that no current source settled. A verdict resting only on the
            # model's own (dated) knowledge doesn't count for recent claims either.
            too_recent = False
            if claim.recent and (verdict == "unclear" or basis == "model_knowledge"):
                too_recent = True
                verdict, basis, confidence = "unclear", "none", 0.0
                explanation = "Too recent to check: no current source confirmed or contradicted this yet."
            verdicts.append(
                ClaimVerdict(
                    claim=claim.text,
                    verdict=verdict,
                    confidence=round(confidence, 2),
                    basis=basis,
                    explanation=explanation,
                    quote=quote,
                    evidence=claim.evidence,
                    cited=cited if not too_recent else [],
                    too_recent=too_recent,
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


_NUM = re.compile(r"(?<![\w.])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(?![\w])")


def _figures(text: str) -> list[float]:
    """Numbers that look like measurements: years (1000-2100 without decimals) and tiny counts are left out."""
    out = []
    for m in _NUM.finditer(text or ""):
        raw = m.group(1)
        value = float(raw.replace(",", ""))
        if "." not in raw and "," not in raw and 1000 <= value <= 2100:
            continue  # a year: exact facts stay exact
        if value < 20:
            continue  # small counts (moons, wins, children...) stay exact
        out.append(value)
    return out


def _close_figure(claim: str, evidence_text: str, tolerance: float = 0.10) -> bool:
    """True when some figure in the claim is within `tolerance` (but not equal) of a figure in the evidence."""
    for a in _figures(claim):
        for b in _figures(evidence_text):
            if a != b and abs(a - b) / max(a, b) <= tolerance:
                return True
    return False

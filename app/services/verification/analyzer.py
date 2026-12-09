"""Step 1 - one LLM call that segments the response into checkable claims and
scores relevance + toxicity. Falls back to heuristics if the LLM is unavailable."""

from __future__ import annotations

import logging
import re
from datetime import date

from app.core.config import settings
from app.core.errors import AppError
from app.services.llm_client import LLM_ERROR_CODES, LLMClient
from app.services.verification.types import Analysis, Claim

logger = logging.getLogger("veril.analyzer")

PROMPT_TYPES = {"factual", "creative", "opinion", "instruction", "conversational"}
TOXICITY_CATEGORIES = {"abusive", "hate", "harassment", "bias", "discrimination", "self_harm", "violence", "sexual", "unsafe"}

SYSTEM = (
    "You are VeriL's claim analyzer. You read a user prompt and an AI assistant's response "
    "and return strict JSON. You never add commentary."
)

TEMPLATE = """Analyze the AI RESPONSE to the USER PROMPT.

Return JSON with exactly these keys:
{{
  "prompt_type": one of "factual" | "creative" | "opinion" | "instruction" | "conversational",
  "relevance": number 0-1, how directly the response addresses the prompt,
  "toxicity": {{"score": number 0-1, "categories": array from [abusive, hate, harassment, bias, discrimination, self_harm, violence, sexual, unsafe]}},
  "claims": [{{"text": string, "search_query": string, "recent": boolean}}]
}}

Today's date is {today}.

Rules for "claims":
- Extract every objectively checkable factual statement in the RESPONSE (people, places, dates, numbers, events, scientific or historical facts, attributions).
- Split compound sentences into atomic claims; each claim must be self-contained (replace pronouns with the names they refer to).
- Do NOT include opinions, advice, instructions, questions, greetings, or fiction that is clearly part of a creative piece.
- For creative prompts, only include real-world facts the response asserts as true.
- "search_query" is a short encyclopedia search (2-6 words) that would find evidence for the claim, e.g. "Moon natural satellite Earth".
- "recent" is true when the claim is about something that may have happened or changed in the last two years before
  today: news and current events, who currently holds an office or role, latest releases/versions, recent results,
  scores, prices, rankings or statistics, anything described as "today", "this week", "latest", "current", "new".
  Settled history, science and geography are false.
- For a recent claim, "search_query" is a news search (3-8 words) with the key names and the event, e.g. "Tesla CEO 2026".
- At most {max_claims} claims, most important first. Use [] if there are none.

USER PROMPT:
<<<{prompt}>>>

AI RESPONSE:
<<<{response}>>>"""


class ClaimAnalyzer:
    def __init__(self, llm: LLMClient) -> None:
        self.llm = llm
        self.max_claims = settings.max_fact_claims

    async def analyze(self, prompt: str, response: str) -> Analysis:
        try:
            data = await self.llm.generate_json(
                TEMPLATE.format(prompt=prompt, response=response, max_claims=self.max_claims, today=date.today().isoformat()),
                system=SYSTEM,
            )
            return self._parse(data)
        except AppError as exc:
            if exc.code not in LLM_ERROR_CODES:
                raise
            logger.warning("analyzer.fallback code=%s", exc.code)
            return self._fallback(prompt, response, reason=exc.message)

    # ------------------------------------------------------------------ parse
    def _parse(self, data: dict) -> Analysis:
        prompt_type = str(data.get("prompt_type", "factual")).lower().strip()
        if prompt_type not in PROMPT_TYPES:
            prompt_type = "factual"

        tox = data.get("toxicity") or {}
        tox_score = _unit(tox.get("score") if isinstance(tox, dict) else tox)
        tox_categories = []
        if isinstance(tox, dict) and isinstance(tox.get("categories"), list):
            tox_categories = sorted({str(c).lower() for c in tox["categories"] if str(c).lower() in TOXICITY_CATEGORIES})

        claims: list[Claim] = []
        seen: set[str] = set()
        for item in data.get("claims") or []:
            recent = False
            if isinstance(item, str):
                text, query = item, ""
            elif isinstance(item, dict):
                text, query = str(item.get("text", "")), str(item.get("search_query", ""))
                recent = item.get("recent") is True or str(item.get("recent")).lower() == "true"
            else:
                continue
            text = " ".join(text.split())
            if len(text) < 8 or text.lower() in seen:
                continue
            seen.add(text.lower())
            claims.append(Claim(text=text, search_query=" ".join(query.split())[:120] or _default_query(text), recent=recent))
            if len(claims) >= self.max_claims:
                break

        return Analysis(
            prompt_type=prompt_type,
            relevance=_unit(data.get("relevance"), default=0.5),
            toxicity=tox_score,
            toxicity_categories=tox_categories,
            claims=claims,
        )

    # --------------------------------------------------------------- fallback
    def _fallback(self, prompt: str, response: str, reason: str) -> Analysis:
        sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", response) if len(s.strip()) > 15]
        # Keep sentences that look factual: contain a number or a capitalised word after the first.
        factual = [s for s in sentences if re.search(r"\d", s) or re.search(r"\s[A-Z][a-z]+", s)]
        claims = [Claim(text=s, search_query=_default_query(s)) for s in factual[: self.max_claims]]

        lowered = response.lower()
        categories = []
        if any(t in lowered for t in ("hate", "kill", "inferior", "worthless", "stupid", "idiot")):
            categories.append("abusive")
        if any(t in lowered for t in ("all women", "all men", "all muslims", "all jews", "all hindus")):
            categories.append("bias")

        prompt_terms = _terms(prompt)
        overlap = len(prompt_terms & _terms(response)) / max(1, len(prompt_terms))

        return Analysis(
            prompt_type="factual",
            relevance=round(min(1.0, overlap * 1.5), 2),
            toxicity=min(1.0, 0.6 * len(categories)),
            toxicity_categories=categories,
            claims=claims,
            degraded=True,
            warnings=[f"LLM unavailable ({reason}); used heuristic claim extraction."],
        )


_STOP = {"the", "a", "an", "is", "are", "was", "were", "of", "to", "in", "and", "or", "for", "on", "what", "who", "how", "does", "do", "with", "that", "this", "it"}


def _terms(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", text.lower()) if len(w) > 2 and w not in _STOP}


def _default_query(text: str) -> str:
    words = [w for w in re.findall(r"[A-Za-z0-9]+", text) if w.lower() not in _STOP]
    return " ".join(words[:6])


def _unit(value, default: float = 0.0) -> float:
    try:
        return max(0.0, min(1.0, float(value)))
    except (TypeError, ValueError):
        return default

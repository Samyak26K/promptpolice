"""Plain data types shared by the verification pipeline."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class Evidence:
    id: str               # short id the verifier cites, e.g. "c1e2"
    source: str           # wikipedia | google_fact_check | web_search (Tavily) | news (Google News)
    title: str
    url: str
    snippet: str


@dataclass
class Claim:
    text: str
    search_query: str = ""
    recent: bool = False  # about news / things that change (office holders, prices, results): gets a live web/news search
    evidence: list[Evidence] = field(default_factory=list)


@dataclass
class ClaimVerdict:
    claim: str
    verdict: str          # supported | contradicted | unclear
    confidence: float     # 0..1, how sure we are of the verdict (not "how true")
    basis: str            # evidence | model_knowledge | none
    explanation: str
    quote: str = ""
    evidence: list[Evidence] = field(default_factory=list)   # all retrieved
    cited: list[Evidence] = field(default_factory=list)      # the ones the verdict relies on
    too_recent: bool = False  # recent claim no current source could settle: shown as "Too recent to check", not scored


@dataclass
class Analysis:
    prompt_type: str      # factual | creative | opinion | instruction | conversational
    relevance: float      # 0..1
    toxicity: float       # 0..1
    toxicity_categories: list[str]
    claims: list[Claim]
    degraded: bool = False
    warnings: list[str] = field(default_factory=list)

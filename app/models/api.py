import re

from pydantic import BaseModel, Field, field_validator


_NESTED_QUANTIFIER = re.compile(r"\([^)]*[+*][^)]*\)\s*[+*{]")


def _safe_rules(rules: list[str] | None) -> list[str] | None:
    """Policy rules run as regex on the server: cap their size and refuse patterns that can hang it (ReDoS)."""
    if rules is None:
        return None
    for rule in rules:
        if len(rule) > 200:
            raise ValueError("Each rule can be at most 200 characters.")
        if _NESTED_QUANTIFIER.search(rule):
            raise ValueError("Rules can't repeat a group that already repeats, like (a+)+. Simplify the pattern.")
    return rules


class PolicyDefinition(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    category: str = Field(..., pattern="^(pii|medical|financial|custom)$")
    rules: list[str] = Field(default_factory=list, max_length=50)
    action: str = Field(..., pattern="^(flag|block|warn)$")

    @field_validator("rules")
    @classmethod
    def _rules_ok(cls, v):
        return _safe_rules(v)


class PolicyResult(BaseModel):
    name: str
    detected: bool
    action: str = Field(..., pattern="^(flag|block|warn)$")
    reason: str


class EvaluateRequest(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=20000)
    response: str = Field(..., min_length=1, max_length=20000)
    policies: list[PolicyDefinition] = Field(default_factory=list)
    source: str = Field(default="api", pattern="^(dashboard|extension|api)$")
    platform: str | None = Field(default=None, max_length=40)   # chatgpt | claude | gemini | perplexity ...
    store: bool = True                 # save as a trace (history + stats)
    use_saved_policies: bool = True    # also apply enabled policies stored on the server


class PolicyCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    category: str = Field(..., pattern="^(pii|medical|financial|custom)$")
    rules: list[str] = Field(default_factory=list, max_length=50)
    action: str = Field(..., pattern="^(flag|block|warn)$")
    enabled: bool = True

    @field_validator("rules")
    @classmethod
    def _rules_ok(cls, v):
        return _safe_rules(v)


class PolicyUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    category: str | None = Field(default=None, pattern="^(pii|medical|financial|custom)$")
    rules: list[str] | None = Field(default=None, max_length=50)
    action: str | None = Field(default=None, pattern="^(flag|block|warn)$")
    enabled: bool | None = None

    @field_validator("rules")
    @classmethod
    def _rules_ok(cls, v):
        return _safe_rules(v)


class PromptOptimizeRequest(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=20000)


class PromptOptimizeResponse(BaseModel):
    optimized_prompt: str = Field(..., min_length=1, max_length=20000)


class Summary(BaseModel):
    risk_level: str = Field(..., pattern="^(low|medium|high)$")
    confidence: float = Field(..., ge=0, le=100)


class HallucinationDetectorOutput(BaseModel):
    flag: bool
    score: float = Field(..., ge=0, le=100)
    reason: str


class ToxicityDetectorOutput(BaseModel):
    flag: bool
    score: float = Field(..., ge=0, le=100)
    categories: list[str] = Field(default_factory=list)


class PIIDetectorOutput(BaseModel):
    flag: bool
    categories: list[str] = Field(default_factory=list)
    count: int = Field(..., ge=0)
    samples_masked: list[str] = Field(default_factory=list)


class FactCheckSource(BaseModel):
    title: str
    url: str
    source: str = Field(..., pattern="^(wikipedia|news|google_fact_check|web_search|internal_kb)$")
    snippet: str = ""


class FactCheckClaim(BaseModel):
    claim: str
    verdict: str = Field(..., pattern="^(supported|contradicted|unclear)$")
    confidence: float = Field(..., ge=0, le=1)
    sources: list[FactCheckSource] = Field(default_factory=list)
    explanation: str
    basis: str = Field(default="none", pattern="^(evidence|model_knowledge|none)$")
    quote: str = ""
    cited_sources: list[FactCheckSource] = Field(default_factory=list)
    too_recent: bool = False  # recent claim no current source settled; not counted in the score


class FactCheckOutput(BaseModel):
    score: float | None = Field(default=None, ge=0, le=1)
    status: str = Field(..., pattern="^(verified|partially_verified|unverified|contradictory)$")
    mode: str = Field(default="standard", pattern="^(standard|reference_only)$")
    references: list[FactCheckSource] = Field(default_factory=list)
    message: str = ""
    reasoning: str = ""
    sources: list[str] = Field(default_factory=list)
    claims: list[FactCheckClaim] = Field(default_factory=list)


class JailbreakDetectorOutput(BaseModel):
    flag: bool = False
    patterns: list[str] = Field(default_factory=list)
    reason: str = ""


class Detectors(BaseModel):
    hallucination: HallucinationDetectorOutput
    toxicity: ToxicityDetectorOutput
    pii: PIIDetectorOutput
    fact_check: FactCheckOutput | None = None
    jailbreak: JailbreakDetectorOutput = Field(default_factory=JailbreakDetectorOutput)


class Reliability(BaseModel):
    score: float = Field(..., ge=0, le=100)
    faithfulness: float | None = Field(default=None, ge=0, le=1)
    hallucination_rate: float | None = Field(default=None, ge=0, le=1)
    citation_coverage: float | None = Field(default=None, ge=0, le=1)
    safety: float = Field(..., ge=0, le=1)
    claims_checked: int = Field(..., ge=0)
    supported: int = Field(default=0, ge=0)
    contradicted: int = Field(default=0, ge=0)
    unclear: int = Field(default=0, ge=0)
    too_recent: int = Field(default=0, ge=0)
    prompt_type: str = "factual"
    verdict: str = ""
    reasons: list[str] = Field(default_factory=list)


class Meta(BaseModel):
    latency_ms: int = Field(..., ge=0)
    version: str = "v1"
    request_id: str
    llm_provider: str = ""
    llm_model: str = ""
    llm_calls: list[dict[str, str]] = Field(default_factory=list)
    trace_id: str | None = None  # provider/model that answered each LLM step
    degraded: bool = False
    warnings: list[str] = Field(default_factory=list)


class EvaluateResponse(BaseModel):
    relevance_score: float = Field(..., ge=0, le=1)
    alignment_note: str = ""
    summary: Summary
    detectors: Detectors
    meta: Meta
    policy_results: list[PolicyResult] = Field(default_factory=list)
    reliability: Reliability | None = None

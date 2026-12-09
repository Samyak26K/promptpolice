"""Recent / news claims: live news + web search as evidence (A) and "Too recent to check" (C)."""

import asyncio

import httpx

from app.services.detectors.pii_detector import PIIDetector
from app.services.evaluation_pipeline import EvaluationPipeline
from app.services.verification import evidence as ev
from app.services.verification.analyzer import ClaimAnalyzer
from app.services.verification.scoring import compute_metrics
from app.services.verification.types import Claim, ClaimVerdict
from app.services.verification.verifier import ClaimVerifier
from tests.unit.test_evaluation_pipeline import FakeLLM, FakeRetriever

RSS = b"""<?xml version="1.0"?><rss><channel>
<item><title>Acme names Jane Doe as new CEO - Daily News</title><link>https://news.example/1</link>
<pubDate>Wed, 09 Dec 2026 08:00:00 GMT</pubDate><source url="https://news.example">Daily News</source>
<description>&lt;a href="x"&gt;Acme names Jane Doe as new CEO&lt;/a&gt;</description></item>
</channel></rss>"""
_REAL = httpx.AsyncClient


def _fake(monkeypatch, handler):
    calls = []

    def wrapped(request):
        calls.append(request)
        return handler(request)

    monkeypatch.setattr(ev.httpx, "AsyncClient", lambda **kw: _REAL(transport=httpx.MockTransport(wrapped), **kw))
    return calls


def _handler(request):
    if "news.google.com" in request.url.host:
        return httpx.Response(200, content=RSS)
    if "tavily" in request.url.host:
        return httpx.Response(200, json={"results": [{"title": "Acme CEO", "url": "https://web.example/a",
                                                      "content": "Jane Doe became Acme's CEO.", "published_date": "2026-12-08"}]})
    return httpx.Response(200, json={"query": {"pages": {}}})


def test_recent_claim_gets_news_and_web_first(monkeypatch):
    calls = _fake(monkeypatch, _handler)
    r = ev.EvidenceRetriever()
    r.tavily_key, r.factcheck_key = "k", ""
    claims = [Claim(text="Jane Doe is Acme's CEO.", search_query="Acme CEO", recent=True),
              Claim(text="Water boils at 100 C.", search_query="boiling point water")]
    asyncio.run(r.attach(claims))
    srcs = [e.source for e in claims[0].evidence]
    assert srcs[:2] == ["web_search", "news"]
    assert "published 2026-12-09" in claims[0].evidence[1].snippet and "Daily News" in claims[0].evidence[1].snippet
    assert claims[1].evidence == []  # settled facts don't trigger a news/web search
    assert sum("news.google.com" in c.url.host for c in calls) == 1


def test_no_tavily_without_key_but_news_still_works(monkeypatch):
    calls = _fake(monkeypatch, _handler)
    r = ev.EvidenceRetriever()
    r.tavily_key = ""
    claims = [Claim(text="Jane Doe is Acme's CEO.", search_query="Acme CEO", recent=True)]
    asyncio.run(r.attach(claims))
    assert [e.source for e in claims[0].evidence] == ["news"]
    assert not any("tavily" in c.url.host for c in calls)


def test_analyzer_reads_recent_flag():
    a = ClaimAnalyzer(llm=None)._parse({"claims": [{"text": "Acme's CEO is Jane Doe.", "search_query": "Acme CEO", "recent": True},
                                                   {"text": "Paris is the capital of France.", "search_query": "Paris"}]})
    assert [c.recent for c in a.claims] == [True, False]


def test_verifier_marks_unsettled_recent_claims_too_recent():
    claims = [Claim(text="Acme's CEO is Jane Doe.", recent=True), Claim(text="Acme's CFO is John Roe.", recent=True),
              Claim(text="Earth has two moons.")]
    data = {"results": [
        {"claim_id": 1, "verdict": "unverifiable", "confidence": 0.3, "evidence_ids": []},
        {"claim_id": 2, "verdict": "contradicted", "confidence": 0.9, "evidence_ids": []},  # only stale model knowledge
        {"claim_id": 3, "verdict": "contradicted", "confidence": 0.9, "evidence_ids": []}]}
    out = ClaimVerifier(llm=None)._parse(claims, data)
    assert [v.too_recent for v in out] == [True, True, False]
    assert out[1].verdict == "unclear" and "Too recent" in out[1].explanation
    assert out[2].verdict == "contradicted"  # settled facts keep the model-knowledge verdict


def test_too_recent_claims_dont_lower_the_score():
    ok = ClaimVerdict(claim="a", verdict="supported", confidence=0.9, basis="evidence", explanation="", cited=[object()])
    new = ClaimVerdict(claim="b", verdict="unclear", confidence=0.0, basis="none", explanation="", too_recent=True)
    alone = compute_metrics([ok], toxicity=0, pii_categories=[], pii_count=0, relevance=1)
    both = compute_metrics([ok, new], toxicity=0, pii_categories=[], pii_count=0, relevance=1)
    assert both.score == alone.score and both.claims_checked == 1 and both.too_recent == 1
    assert both.risk_level == "low" and any("too recent" in r for r in both.reasons)


def test_pipeline_reports_too_recent():
    analysis = {"prompt_type": "factual", "relevance": 0.9, "toxicity": {"score": 0, "categories": []},
                "claims": [{"text": "Acme named Jane Doe CEO today.", "search_query": "Acme CEO", "recent": True}]}
    llm = FakeLLM(analysis, {"results": [{"claim_id": 1, "verdict": "unverifiable", "confidence": 0.2, "evidence_ids": []}]})
    pipe = EvaluationPipeline(llm=llm, analyzer=ClaimAnalyzer(llm), retriever=FakeRetriever(),
                              verifier=ClaimVerifier(llm), pii_detector=PIIDetector())
    out = asyncio.run(pipe.evaluate(prompt="Acme news?", response="Acme named Jane Doe CEO today.", request_id="t"))
    assert out.reliability.too_recent == 1 and out.reliability.claims_checked == 0
    assert out.detectors.fact_check.claims[0].too_recent is True
    assert out.summary.risk_level == "medium" and out.reliability.score <= 74  # nothing confirmed: never "looks right"
    assert "too recent to check" in out.reliability.verdict

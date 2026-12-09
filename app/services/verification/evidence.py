"""Step 2 - retrieve evidence for each claim (Wikipedia article text + Google Fact Check).
Claims the analyzer marked "recent" (news, current office holders, prices, results...) also get a live search:
Tavily web search when TAVILY_API_KEY is set, plus the free Google News search feed (no key).
All lookups run concurrently and are cached in memory."""

from __future__ import annotations

import asyncio
import logging
import html
import re
import time
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime

import httpx

from app.core.config import settings
from app.services.verification.types import Claim, Evidence

logger = logging.getLogger("veril.evidence")

WIKI_API = "https://en.wikipedia.org/w/api.php"
FACTCHECK_API = "https://factchecktools.googleapis.com/v1alpha1/claims:search"
TAVILY_API = "https://api.tavily.com/search"
GNEWS_RSS = "https://news.google.com/rss/search"
# Wikimedia blocks clients whose User-Agent has no contact URL/email (robot policy).
# Set EVIDENCE_CONTACT in .env to your project page (e.g. the GitHub repo URL).
HEADERS = {"User-Agent": f"VeriL/0.3 (+{settings.evidence_contact}; educational LLM reliability project)"}
SNIPPET_CHARS = 1500
BREAKER_FAILURES = 3        # consecutive failures before a source is paused
BREAKER_PAUSE_SECONDS = 300


class EvidenceRetriever:
    def __init__(self) -> None:
        self.timeout = settings.fact_check_timeout_seconds
        self.ttl = settings.fact_check_cache_ttl_seconds
        self.per_claim = settings.max_fact_sources_per_claim
        self.factcheck_key = settings.google_fact_api_key
        self._cache: dict[str, tuple[float, list[dict]]] = {}
        # Simple circuit breaker per source: {source: [consecutive_failures, paused_until]}
        self.tavily_key = settings.tavily_api_key
        self.news_search = settings.news_search
        self._breaker: dict[str, list[float]] = {"wikipedia": [0, 0.0], "google_fact_check": [0, 0.0], "web_search": [0, 0.0], "news": [0, 0.0]}

    def _paused(self, source: str) -> bool:
        return time.monotonic() < self._breaker[source][1]

    def _record(self, source: str, ok: bool) -> None:
        state = self._breaker[source]
        if ok:
            state[0] = 0
            return
        state[0] += 1
        if state[0] >= BREAKER_FAILURES:
            state[1] = time.monotonic() + BREAKER_PAUSE_SECONDS
            state[0] = 0
            logger.warning("evidence.source_paused source=%s seconds=%s", source, BREAKER_PAUSE_SECONDS)

    async def attach(self, claims: list[Claim]) -> list[str]:
        """Fill claim.evidence in place. Returns warnings (e.g. a source was down)."""
        warnings: list[str] = []
        async with httpx.AsyncClient(timeout=self.timeout, headers=HEADERS) as client:
            results = await asyncio.gather(
                *(self._for_claim(client, idx, claim, warnings) for idx, claim in enumerate(claims))
            )
        for claim, evidence in zip(claims, results):
            claim.evidence = evidence
        return sorted(set(warnings))

    async def _for_claim(self, client: httpx.AsyncClient, idx: int, claim: Claim, warnings: list[str]) -> list[Evidence]:
        live = claim.recent and self.news_search
        wiki, factcheck, web, news = await asyncio.gather(
            self._wikipedia(client, claim.search_query or claim.text, warnings),
            self._factcheck(client, claim.text, warnings),
            self._tavily(client, claim.text, warnings) if live else _none(),
            self._google_news(client, claim.search_query or claim.text, warnings) if live else _none(),
        )
        if live:
            # Current sources first; one encyclopedia/fact-check item for background.
            merged = ((web[:3] + news[:3])[: self.per_claim] + (factcheck[:1] or wiki[:1]))
        else:
            merged = (wiki[:2] + factcheck[:2] + wiki[2:])[: self.per_claim]
        return [
            Evidence(id=f"c{idx + 1}e{n + 1}", source=e["source"], title=e["title"], url=e["url"], snippet=e["snippet"])
            for n, e in enumerate(merged)
        ]

    # --------------------------------------------------------------- sources
    async def _wikipedia(self, client: httpx.AsyncClient, query: str, warnings: list[str]) -> list[dict]:
        key = f"wiki:{query.lower()}"
        cached = self._get(key)
        if cached is not None:
            return cached
        if self._paused("wikipedia"):
            warnings.append("Wikipedia temporarily skipped after repeated failures.")
            return []
        params = {
            "action": "query",
            "format": "json",
            "generator": "search",
            "gsrsearch": query,
            "gsrlimit": 3,
            "prop": "extracts|info",
            "exintro": 1,
            "explaintext": 1,
            "exchars": SNIPPET_CHARS,
            "exlimit": 3,
            "inprop": "url",
            "redirects": 1,
        }
        try:
            res = await client.get(WIKI_API, params=params)
            res.raise_for_status()
            pages = (res.json().get("query") or {}).get("pages") or {}
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning("evidence.wikipedia_failed %s", exc.__class__.__name__)
            self._record("wikipedia", ok=False)
            warnings.append("Wikipedia lookup failed for some claims.")
            return []
        self._record("wikipedia", ok=True)

        items = sorted(pages.values(), key=lambda p: p.get("index", 99))
        out = [
            {
                "source": "wikipedia",
                "title": p.get("title", ""),
                "url": p.get("fullurl") or f"https://en.wikipedia.org/wiki/{p.get('title', '').replace(' ', '_')}",
                "snippet": " ".join(str(p.get("extract", "")).split()),
            }
            for p in items
            if p.get("extract")
        ]
        self._put(key, out)
        return out

    async def _factcheck(self, client: httpx.AsyncClient, claim: str, warnings: list[str]) -> list[dict]:
        if not self.factcheck_key or self._paused("google_fact_check"):
            return []
        key = f"fc:{claim.lower()}"
        cached = self._get(key)
        if cached is not None:
            return cached
        try:
            res = await client.get(FACTCHECK_API, params={"query": claim[:200], "key": self.factcheck_key, "pageSize": 3, "languageCode": "en"})
            res.raise_for_status()
            data = res.json()
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning("evidence.factcheck_failed %s", exc.__class__.__name__)
            self._record("google_fact_check", ok=False)
            warnings.append("Google Fact Check lookup failed for some claims.")
            return []
        self._record("google_fact_check", ok=True)

        out = []
        for item in data.get("claims") or []:
            for review in (item.get("claimReview") or [])[:1]:
                publisher = (review.get("publisher") or {}).get("name", "fact-checker")
                out.append(
                    {
                        "source": "google_fact_check",
                        "title": f"{publisher}: {review.get('title') or item.get('text', '')}"[:200],
                        "url": review.get("url", ""),
                        "snippet": f"Reviewed claim: \"{item.get('text', '')}\" - rated \"{review.get('textualRating', 'unrated')}\" by {publisher}.",
                    }
                )
        self._put(key, out)
        return out

    async def _tavily(self, client: httpx.AsyncClient, query: str, warnings: list[str]) -> list[dict]:
        if not self.tavily_key or self._paused("web_search"):
            return []
        key = f"tv:{query.lower()}"
        cached = self._get(key)
        if cached is not None:
            return cached
        try:
            res = await client.post(TAVILY_API, headers={"Authorization": f"Bearer {self.tavily_key}"},
                                    json={"query": query[:300], "search_depth": "basic", "max_results": 4})
            res.raise_for_status()
            data = res.json()
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning("evidence.tavily_failed %s", exc.__class__.__name__)
            self._record("web_search", ok=False)
            warnings.append("Web search failed for some recent claims.")
            return []
        self._record("web_search", ok=True)
        out = []
        for r in data.get("results") or []:
            when = str(r.get("published_date") or "")[:10]
            out.append({"source": "web_search", "title": str(r.get("title", ""))[:200], "url": r.get("url", ""),
                        "snippet": (f"(published {when}) " if when else "") + " ".join(str(r.get("content", "")).split())[:SNIPPET_CHARS]})
        self._put(key, out)
        return out

    async def _google_news(self, client: httpx.AsyncClient, query: str, warnings: list[str]) -> list[dict]:
        """Free Google News search feed: headline, outlet and date of the most relevant recent articles."""
        if self._paused("news"):
            return []
        key = f"gn:{query.lower()}"
        cached = self._get(key)
        if cached is not None:
            return cached
        try:
            res = await client.get(GNEWS_RSS, params={"q": query[:200], "hl": "en-US", "gl": "US", "ceid": "US:en"})
            res.raise_for_status()
            root = ET.fromstring(res.content)
        except (httpx.HTTPError, ET.ParseError) as exc:
            logger.warning("evidence.news_failed %s", exc.__class__.__name__)
            self._record("news", ok=False)
            warnings.append("News search failed for some recent claims.")
            return []
        self._record("news", ok=True)
        out = []
        for item in root.iter("item"):
            title = (item.findtext("title") or "").strip()
            outlet = (item.findtext("source") or "").strip()
            when = ""
            try:
                when = parsedate_to_datetime(item.findtext("pubDate") or "").date().isoformat()
            except (TypeError, ValueError):
                pass
            desc = " ".join(html.unescape(re.sub(r"<[^>]+>", " ", item.findtext("description") or "")).split())
            snippet = f"Headline: {title}" + (f" ({outlet}" + (f", published {when})" if when else ")") if outlet or when else "")
            if desc and desc not in title:
                snippet += f". {desc}"
            out.append({"source": "news", "title": title[:200], "url": item.findtext("link") or "", "snippet": snippet[:SNIPPET_CHARS]})
            if len(out) >= 5:
                break
        self._put(key, out)
        return out

    # ----------------------------------------------------------------- cache
    def _get(self, key: str) -> list[dict] | None:
        hit = self._cache.get(key)
        if hit and time.monotonic() - hit[0] < self.ttl:
            return hit[1]
        return None

    def _put(self, key: str, value: list[dict]) -> None:
        if len(self._cache) > 2000:
            self._cache.clear()
        self._cache[key] = (time.monotonic(), value)

    async def check_reachable(self) -> bool:
        try:
            async with httpx.AsyncClient(timeout=5, headers=HEADERS) as client:
                res = await client.get(WIKI_API, params={"action": "query", "format": "json", "meta": "siteinfo"})
            return res.status_code < 400
        except httpx.HTTPError:
            return False


async def _none() -> list[dict]:
    return []

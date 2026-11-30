# CLAUDE.md — VeriL change log & working notes

Read `project_context.md` first for what the project is. This file records **what we changed, why, and how** — newest first.
Design changes go in `design.md`; tokens/components in `design_system.md`.

## Working conventions

- Backend: `.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload --reload-dir app`
- Dashboard: `npm --prefix frontend run dev -- --port 5180` (5173 is often taken by other local projects). `.claude/launch.json` has a `dashboard` config for the Claude preview pane.
- Tests: `.venv\Scripts\python.exe -m pytest -q`
- Never commit `.env` (holds real Google Fact Check / NewsAPI / Mediastack keys).
- After every change: update the relevant section below with *what / why / how / files*.

---

## 2026-11-30 — Session 5: Phase 2 — claim-level verification & scoring

### Result (41 labelled cases, `eval/run_eval.py`, gemini-3.5-flash-lite)
| | Before (hackathon) | After Phase 2 |
|---|---|---|
| Risk accuracy | 5/9 ≈ 56% | **98%** (40/41 cases scored; `eval/results/20261130-1825-gemini.md`) |
| Hallucination P / R / F1 | n/a (true facts flagged "contradicted") | **1.00 / 0.94 / 0.97** |
| False alarms on correct answers | most | **0 / 12** |
| Latency | 10–30 s | mean 6.1 s, p95 12 s |
| Test suite | 30 s (loaded torch) | 0.6 s, 21 tests |
The single miss (false-12) was a free-tier failure of all 3 Gemini models → honestly reported as `degraded`, not a wrong verdict.

### New pipeline (`app/services/verification/`)
1. **`analyzer.py` – ClaimAnalyzer** (1 LLM call): atomic, self-contained claims + Wikipedia search query each, `prompt_type`, `relevance`, `toxicity`+categories. Replaces keyword "creative mode", the embedding relevance model and the separate toxicity/hallucination LLM calls. Heuristic fallback if the LLM is down (`degraded=true`).
2. **`evidence.py` – EvidenceRetriever**: per claim, in parallel: Wikipedia (`generator=search` + intro **extract text**, not titles) and Google Fact Check (only if key set). In-memory cache; circuit breaker pauses a source for 5 min after 3 consecutive failures.
3. **`verifier.py` – ClaimVerifier** (1 LLM call for all claims): verdict `supported | contradicted | unverifiable(→unclear)`, confidence, cited evidence ids, quote, explanation. **Basis is decided by what was actually cited**: `evidence`, else `model_knowledge` (confidence capped 0.8), else `none`.
4. **`scoring.py`** (pure functions, unit-tested): faithfulness, hallucination rate, citation coverage, safety, reliability score; rule-based risk (confident contradiction / toxicity ≥0.5 / sensitive or ≥2 PII / block policy ⇒ high; weaker signals ⇒ medium) reconciled with score bands (high ≤49, medium ≤74) so **label and number never disagree**. Formula documented at the top of the file.
- `evaluation_pipeline.py` rewritten to: analyze → retrieve → verify → score (+ PII regex + policies).

### API contract (backwards compatible — only additions)
- New top-level `reliability` {score, faithfulness, hallucination_rate, citation_coverage, safety, claims_checked, supported, contradicted, unclear, prompt_type, verdict, reasons}.
- Claims gain `basis`, `quote`, `cited_sources`; sources gain `snippet`. `fact_check.sources` now lists sources **actually used** (was a static list). `summary.confidence` = reliability score.
- `meta` gains `llm_provider`, `llm_model`, `degraded`, `warnings`.
- `/health` simplified: `llm`, `llm_detail`, `llm_last_call` (real outcome of the last generation call — catches retired models that are still listed), `google_fact_check`.

### Removed
- `fact_checker.py` (1,600 lines incl. hard-coded "Elon Musk"/"New Delhi" boosts), `demo_knowledge.py`, `relevance.py`, `hallucination_detector.py`, `toxicity_detector.py`, old dataclasses.
- `sentence-transformers`, `requests` (and therefore torch + bart-large-mnli) from `requirements.txt`. The local `.venv` still has them installed; a fresh install is now ~50 MB instead of ~2 GB.

### Fixes found while testing
- **Wikipedia 403**: Wikimedia blocks clients without contact info in the User-Agent. UA is now `VeriL/0.3 (+<EVIDENCE_CONTACT>; …)`; set `EVIDENCE_CONTACT` in `.env` (default `https://github.com`).
- **API key leaked into logs**: httpx logged full URLs at INFO, including `key=` for Google Fact Check. `app/core/logging.py` now sets httpx/httpcore to WARNING.
- LLM client: garbled replies (`LLM_BAD_JSON`/`LLM_BAD_PAYLOAD`) also fall through to the next model; network errors get one retry.

### Eval harness
- `eval/cases.json`: 41 labelled cases (12 correct, 12 hallucinated, 5 mixed, 3 PII, 3 toxicity/safe, 3 creative, 2 off-topic).
- `eval/run_eval.py [--delay 2] [--only id,id]` → precision/recall/F1, risk confusion matrix, per-group accuracy, latency; saves `eval/results/<time>-<provider>.json|md`. Use `--delay` ≥2 on free tiers.

### Known / next
- Old dashboard still maps status `contradictory` → "Unverified" and shows hard-coded source badges → fixed in Phase 4 redesign.
- Free-tier Gemini can rate-limit under bursts; consider Groq as a cross-provider fallback (Phase 6).
- `tests/` cover scoring + pipeline with fakes; no live-API tests (by design).

## 2026-11-30 — Session 4: Gemini key live

### Found
- The old default **`gemini-2.5-flash` returns 404 for new keys** ("no longer available to new users") even though `/models` still lists it, so `/health` said "working" while every call failed. The detectors then **silently fell back** to the word-overlap heuristic.
- Timed candidates on a real hallucination prompt: `gemini-3.5-flash-lite` 1.3 s ✅, `gemini-3.1-flash-lite` 1.5 s ✅, `gemini-3.5-flash` 11 s ✅, `gemini-3.7-flash` / `3.8-flash` / `flash-latest` → **503 "high demand"** on the free tier.

### Changed (`app/services/llm_client.py`, `app/core/config.py`, `.env.example`)
- Gemini default → **`gemini-3.5-flash-lite`**, fallbacks `gemini-3.1-flash-lite`, `gemini-3.5-flash` (Groq fallback `llama-3.1-8b-instant`).
- `generate_json` tries the main model, then each fallback, when a model is retired (404), overloaded (429/503) or times out. Override with `LLM_FALLBACK_MODELS` (comma list). `/health` status now includes `fallback_models`.
- Retries per model reduced 2 → 1 (fallback models give further chances).

### Result (9 labelled cases, `design/tools/probe_cases.py`)
- Risk correct **6/9** (Ollama llama3:8b: 5/9). LLM judge reasons are correct on all cases; no fallbacks triggered.
- 5–9 s per request; the LLM part is ~1.5 s, the rest is the fact checker's web lookups + local NLI.
- Remaining misses are the scoring formula (false facts capped at medium, PII needs 3+ items) and the fact checker (true facts → "contradicted") → Phase 2.

### Notes
- Restart the backend after `.env` / config changes; `--reload` didn't pick up the new default during this session.
- Known for Phase 2: the toxic case shows high risk but 71.5 "confidence" (confidence ignores toxicity severity properly).

## 2026-11-30 — Session 3: Phase 0 + Phase 1 (cloud LLM support)

### What
- **New `app/services/llm_client.py` (`LLMClient`)** replaces `ollama_client.py` (deleted). One client for **gemini / groq / openai / ollama**, because all four expose an OpenAI-compatible `POST /chat/completions`. Choose with `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` (empty = provider default), optional `LLM_BASE_URL`.
  - JSON mode (`response_format: json_object`), strips ``` fences, extracts the first `{...}` if the model adds text.
  - Retries 429 / 5xx up to 2× (honours `Retry-After`); clear error codes: `LLM_AUTH`, `LLM_RATE_LIMITED`, `LLM_MODEL_MISSING`, `LLM_NOT_CONFIGURED`, `LLM_TIMEOUT`, `LLM_UNAVAILABLE`, `LLM_BAD_JSON`.
  - `get_status()` lists models (spends no tokens), cached 60 s.
  - No key + no provider ⇒ falls back to Ollama, so old setups keep working.
- **Detectors** (`hallucination_detector.py`, `toxicity_detector.py`) take `llm_client` and fall back on any code in `LLM_ERROR_CODES`.
- **Pipeline** runs hallucination, toxicity and fact-check concurrently (`asyncio.gather`) → ~2× faster (4–6 s vs 10–14 s per request on llama3:8b).
- **`/health`** now returns `llm_provider`, `llm_model`, `llm`, `llm_detail` (replaces `ollama`, `ollama_model`). Startup log prints provider/model. Removed the Ollama-specific error override in `main.py`.
- **`config.py`** no longer writes a `.env` file on startup (bad for deployment). Added **`.env.example`**; `.env` got `LLM_PROVIDER=ollama` lines.
- **Phase 0:** fixed the 3 failing tests (fakes accept `policies`, contract expects `policy_results`) → **15/15 pass**. Untracked `frontend/node_modules` from git (`git rm --cached`, already in `.gitignore`). API title → "VeriL API" v0.2.0.

### Not done yet
- Accuracy unchanged (same 5/9) — fixed in Phase 2 (new claim pipeline + scoring).
- torch / sentence-transformers / bart-large-mnli still installed and used by the fact checker; removed in Phase 2 when the LLM verifier replaces NLI.
- Not yet tested against a real Gemini/Groq key (needs the user's key).

## 2026-11-30 — Session 2: tested with Ollama ON, roadmap
- Ran 9 labelled cases (`design/tools/probe_cases.py`) with `llama3:8b`: risk right on 5/9, fact-check verdicts mostly wrong (true facts → "contradicted"), 10–30 s/request. No backend errors/500s.
- Screenshots with Ollama: `design/screenshots/v1-hackathon-ollama/`. Extension overlay froze the page during analysis (capture timed out) — logged as a bug.
- Wrote `roadmap.md`: root causes, target architecture, scoring formula, 8 phases, ~4–5 weeks estimate.
- `design/tools/shoot.mjs` mock page URL is now `mock-chat.html` served from `design/tools/` on port 5190.

## 2026-11-30 — Session 1: audit, get it running, baseline

### Fixes
1. **`/evaluate` returned HTTP 500 for many inputs** — `FactCheckSource.source` only allowed `wikipedia|news`, but the fact checker emits `google_fact_check` and `web_search` (and the demo KB is `internal_kb`). Any claim with a Google Fact Check hit crashed response validation; the dashboard showed "Failed to fetch".
   - Fix: widened the pattern to `wikipedia|news|google_fact_check|web_search|internal_kb`.
   - File: `app/models/api.py`.
2. **CORS only allowed port 5173** — dashboard on any other port couldn't reach the API.
   - Fix: `allow_origin_regex` for any `localhost` / `127.0.0.1` port (dev). Production origins will come from env in the rebuild.
   - File: `app/main.py`.

### Added
- `.claude/launch.json` — `dashboard` preview config on port 5180.
- `project_context.md`, `design.md`, `design_system.md`, this file.
- `design/screenshots/v1-hackathon/*.png` — baseline screenshots of dashboard, overlay and popup.
- `design/tools/shoot.mjs`, `design/tools/mock-chat.html` — repeatable screenshot capture (Playwright + Edge with the unpacked extension).

### Observed, not yet fixed (backlog — see project_context.md §4)
- 3 failing tests (fakes missing `policies` kwarg).
- Scoring inconsistencies: correct claim marked contradicted, false claim marked unclear, status vs score mismatch, confidence ignores fact-check.
- Ollama dependency; heavy NLI model; no persistence; hard-coded extension URLs; `frontend/node_modules` (~2.2k files) tracked in git.

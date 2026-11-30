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

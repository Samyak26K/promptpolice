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

## 2026-12-01 — Session 8: final design (Notebook + extension) and accounts backend

### Design (canvas https://claude.ai/artifact/DLxkBcNK34G5yDi4T4ydAN, logged in `design.md`)
- "Notebook final" page: Check, Result (with Spaces gauge), History, Insights (outlined sections; Recently caught above By model), Policies, Settings, Sign in — dark (default) and light, phone-width Result/Insights.
- Settings: **API address removed** (built in at deploy time); added Account and Privacy.
- "Extension" page: in-page score pill, Chrome side panel (checking / result / typing guard / sign in), toolbar popup, light panel.
- Motion spec: gauge fill, staggered fade-in, expand, press, skeleton, toasts; transform/opacity only; off under reduced motion.

### Accounts backend (no login needed; optional sign-in)
- **Model:** every extension install / dashboard browser gets a **guest user + bearer token** automatically. Optional **email + password** account; registering as a guest upgrades that guest in place; signing in moves the guest's checks and policies into the account and revokes the guest token.
- **Tables** (`app/db/models.py`): `users` (kind guest|registered, email, scrypt password hash), `tokens` (SHA-256 hash only, label, last used, revoked), `link_codes` (2-minute single-use). `traces` and `policies` gained `user_id` (indexed). `database.py` adds the column to existing SQLite/Postgres DBs on startup (tiny forward-only migration; use Alembic before production).
- **Code:** `app/auth/service.py` (hashing, tokens, guest/register/login, link codes, delete data), `app/auth/deps.py` (`current_user` / `optional_user` from `Authorization: Bearer`), `app/auth/limits.py` (per-user daily limit, `DAILY_CHECK_LIMIT`, default 200, in-memory), `app/api/v1/routes/auth.py`.
- **Endpoints:** `POST /auth/guest`, `/auth/register`, `/auth/login`, `/auth/logout`, `GET /auth/me`, `POST /auth/link-code`, `/auth/link-code/redeem`, `DELETE /me/data`.
- **Now require a token:** `/evaluate`, `/prompt/optimize` (both count toward the daily limit), `/traces*`, `/stats`, `/policies*`. Every query is filtered by `user_id`; other users' items return 404.
- **Clients:** dashboard `api/client.js` and extension `utils/apiClient.js` create a guest token on first use, store it (`localStorage` / `chrome.storage.local` key `veril.token`), send it, and re-create it once on 401. Extension evaluations send `source: "extension"`.
- **Note:** the 86 checks saved before accounts have no owner, so they no longer appear in History/Insights (they stay in `veril.db`).

### Tests
- `tests/helpers.py` `guest_client()`; existing tests use it. New `tests/unit/test_auth.py` (9 tests): 401 without token, guest isolation, register keeps data, validation/duplicate email, login moves guest data and retires guest token, link code single use, logout, delete my data, daily limit. **41 tests pass.**
- Live: guest token → evaluate → saved under that guest only; dashboard auto-guest check in the browser (Mona Lisa / van Gogh → 30/100, 2 contradicted).

### Next
- Rebuild the dashboard in the Notebook design (sign-in page, account in sidebar, Settings without API address, motion).
- Rebuild the extension (side panel, pill, popup, sign-in, View in dashboard via link code).
- Google sign-in needs a Google OAuth client ID from the team.

## 2026-11-30 — Session 7: Phase 4 — dashboard redesign

### What / why
The hackathon dashboard was one 1,000-line `App.jsx` styled with the Tailwind CDN script, with no routing, local-only audit logs and hard-coded source badges. Rebuilt it as a small multi-page React app on top of the Phase 3 API, with the "proofreader's desk" design (see `design.md` and `design_system.md`).

### How (all in `frontend/`)
- Deps: `react-router-dom@6.28`, `lucide-react@0.460`. **Tailwind CDN removed**; plain CSS with tokens in `src/styles.css` (light + dark via `prefers-color-scheme`, override in `localStorage` `veril.theme`). Fonts: Schibsted Grotesk + Newsreader (Google Fonts).
- `src/api/client.js`: one client for `/health`, `/evaluate` (sends `source: "dashboard"`), `/traces`, `/stats`, `/policies`. API base = `localStorage` `veril.apiBaseUrl` → `VITE_API_BASE_URL` → `http://127.0.0.1:8001`. Network errors explain how to fix them.
- `src/lib/marks.js`: maps each (rephrased) claim to the response sentence with the highest word overlap (≥ 0.34) so it can be marked inline; unplaced claims still get notes.
- `src/lib/format.js`: labels, headline sentence, %/time formatting.
- `src/components/ResultView.jsx`: verdict header, marked-up manuscript (sticky), margin notes (contradicted first, hover-linked to marks), six signals, meta line.
- Pages: `Analyze` (form → real pipeline steps while waiting → result; reads the extension handoff `#safenetTransfer=` / `?safenetPayload=` and runs it with `source: "extension"`), `History`, `TraceDetail` (`/history/:id`), `Insights` (SVG bar chart, no chart library), `Policies`, `Settings`.
- Deleted: old `App.jsx` contents, `src/api/apiClient.js`, local audit-log/policy localStorage code (now server-side).
- Build: 206 KB JS / 66 KB gzipped.

### Backend tweaks
- `/traces` list items now include `supported` and `unclear` (for the per-row claim tally).
- Risk reasons/verdict text pluralise properly ("1 claim", "2 claims") instead of "claim(s)".

### Verified
- Live in the browser: example check → 49/100, high risk, sentence 2 struck through, notes with Wikipedia quotes; history filters; insights with 87 traces; policy created through the form; settings status. All API requests 200; 32 backend tests pass.
- Screenshots: `design/screenshots/v2-phase4/` (7 pages × light/dark/mobile), script `design/tools/shoot_dashboard.mjs` (Playwright + Edge, `CHROMIUM` env var).

### Notes
- Windows `uvicorn --reload` again missed a change; restart the backend after backend edits.
- Next: Phase 5 — extension redesign in the same language (side panel), `source: "extension"`, configurable API URL.

## 2026-11-30 — Session 6: Groq backup provider + Phase 3 (storage, history, stats, policies)

### Groq as cross-provider backup (`app/services/llm_client.py`, `config.py`, `.env.example`)
- New settings `LLM_BACKUP_PROVIDER`, `LLM_BACKUP_API_KEY`, `LLM_BACKUP_MODEL`. Chain per call: main model → main provider's fallback models → backup provider's models. Also used when the main provider has no key.
- `LLMClient(provider=…, api_key=…, model=…)` can now be constructed for any provider (used for the backup).
- **Groq defaults updated**: `llama-3.3-70b-versatile` and `llama-3.1-8b-instant` return 404 on new keys. Default is now `openai/gpt-oss-120b`, fallbacks `qwen/qwen3.8-27b`, `openai/gpt-oss-20b` (all ~0.3–1.2 s).
- `meta.llm_calls` lists which provider/model answered each LLM step; `meta.llm_provider/llm_model` now show the one that actually answered (was the configured one). Context var `llm_usage` collects this per request.
- `tests/unit/test_llm_backup.py` — 4 tests for the chain (fake HTTP).

### Eval results (40 cases — earlier notes said 41, the set has 40)
| Setup | Risk acc. | Halluc. P / R / F1 | Mean / p95 latency | Notes |
|---|---|---|---|---|
| **Gemini 3.5 flash-lite (main) + Groq backup** | **100%** | **1.00 / 1.00 / 1.00** | 4.3 s / 7.0 s | 0 degraded; backup never needed (`eval/results/20261130-1840-gemini.md`) |
| Groq gpt-oss-120b as main | 95% | 0.80 / 1.00 / 0.89 | 9.6 s / 17.8 s | stricter: flagged Einstein-1915 (published 1916), treated a card number / contact email / opinion as factual claims; 9 rate-limit switches to qwen (`…-1848-groq.md`) |
| Failover test (Gemini models deliberately broken) | 6/6 | 1.00 / 1.00 / 1.00 | ~7.5 s | log shows `gemini-broken → gemini-also-broken → switching_to_backup groq` (`…-1849-failover-gemini-to-groq.md`) |
- `eval/run_eval.py` now prints `via <provider/model>` per case and a "which model answered" summary.
- **Decision:** keep Gemini as main, Groq as backup.

### Phase 3 — persistence (`app/db/`)
- `database.py`: SQLAlchemy 2 engine from `DATABASE_URL` (default `sqlite:///./veril.db`, git-ignored; `postgres://`/`postgresql://` URLs auto-converted to `postgresql+psycopg://` for Neon). SQLite FK cascade enabled. `init_db()` runs `create_all` at startup (no migrations yet — fine while the schema is young; add Alembic before production data matters).
- `models.py`: **traces** (source, platform, PII-masked prompt/response, prompt_type, provider/model, latency, degraded, risk, score, faithfulness, hallucination_rate, citation_coverage, safety, relevance, toxicity, pii_count, claim counts, verdict, full result JSON), **trace_claims** (verdict, confidence, basis, explanation, quote, cited sources), **policies**.
- `repository.py`: save/list/get/delete/clear traces, `stats(days)`, policy CRUD. Sync SQLAlchemy, called with `asyncio.to_thread`.
- **Privacy:** `PIIDetector.mask_text()` masks emails/phones/SSNs/cards before anything is stored (`john.doe@gmail.com` → `j***@gmail.com`).

### New / changed API
- `POST /api/v1/evaluate` new optional fields: `source` (dashboard|extension|api), `platform`, `store` (default true), `use_saved_policies` (default true → enabled server policies are merged with request policies). Response `meta.trace_id`. Storage failures never fail the evaluation (warning added instead). `STORE_TRACES=false` disables saving globally.
- `GET /api/v1/traces?limit&offset&risk&source&model&q&flagged` · `GET /api/v1/traces/{id}` · `DELETE /api/v1/traces/{id}` · `DELETE /api/v1/traces`
- `GET /api/v1/stats?days=30` → totals (traces, avg score, high risk, flagged hallucinations, claims checked, micro-averaged hallucination rate & faithfulness, citation coverage, latency, degraded, PII exposures), risk distribution, by source, daily series, by model, recent contradictions.
- `GET/POST /api/v1/policies`, `PATCH/DELETE /api/v1/policies/{id}`.
- Startup log prints database URL (password hidden) and backup LLM.

### Tests
- `tests/conftest.py` points the app at a temp SQLite DB. `tests/unit/test_storage.py` (7 tests): masking, save+list+filter+search, `store:false`, stats, delete, policy CRUD + saved policies applied/disabled. **32 tests pass in <1 s.**

### Live check
- 86 traces from the eval runs: `/stats` shows per-model averages (Gemini 4.1 s vs Groq 7.8 s vs qwen 16.5 s), daily series and recent contradictions; `/traces?flagged=true` returns 39; stored PII is masked.

### Next
- Phase 4: dashboard redesign on top of `/traces`, `/stats`, `/policies` (Analyze, History, Trace detail, Insights, Policies, Settings).
- Not done: auth/API keys (anyone who can reach the API can read history) — needed before public deployment (Phase 6).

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

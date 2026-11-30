# VeriL — Project Context

> Paste this file into any AI tool (ChatGPT, Gemini, Claude, Cursor…) to give it full context on the project.
> Last updated: 2026-11-30

## 1. What it is

**VeriL** (repo/code name: *SafeNet AI*) is an **LLM reliability & hallucination-detection platform**. You give it a prompt and an AI-generated response; it splits the response into claims, checks each claim against external evidence, scans for toxicity / PII / policy violations, and returns an explainable risk + reliability score.

It ships as three surfaces:

| Surface | What it does |
|---|---|
| **Backend** (FastAPI, Python) | Scoring pipeline: hallucination, toxicity, PII, fact-check (claim-level), relevance, policy engine, prompt optimizer. |
| **Web dashboard** (React + Vite) | Paste prompt/response → see scores, claim verdicts with evidence links, explainability, policies, audit log. |
| **Browser extension** (Chrome MV3) | Runs on ChatGPT / Claude / Gemini / Perplexity. Extracts the latest prompt+response, analyzes it in an in-page overlay, realtime PII/policy guard on the input box (block/warn/mask), prompt optimizer, hands off to the dashboard for the detailed view. |

Origin: built in 24 hours at a hackathon (April 2026). Now the team's **B.E. (IT) final-year project** (Session 2026-27).

## 2. Academic framing

- College: Prof Ram Meghe College of Engineering & Management, Badnera-Amravati — Dept. of Information Technology (Sant Gadge Baba Amravati University).
- Title: **"VeriL — AI Model Governance & Hallucination Detection Platform"**.
- Guide: Prof. Abhijit G. Kalbande. Team: Samyak Khobragade, Parth Lonkar, Ayesha Sheikh, Anandi Hadole.
- Report & seminar deck live one folder up (`../VeriL_Project_Report new formatt.pdf`, `../VeriL-AI Model Governance Hallucination Detection Platform.pptx`).

What the report/deck **promise** (the bar the finished project should meet):

1. **Observe** — capture a trace for every LLM interaction: prompt, response, model, latency, tokens, failures, request ID.
2. **Verify** — claim segmentation → evidence retrieval → entailment / contradiction / consistency checks.
3. **Score** — an explainable composite **reliability score**.
4. **Improve** — dashboards, trends by model/prompt/time, alerts, trace explorer.

Metrics named in the report (Table 3.2): **Hallucination rate** (% claims unsupported/contradicted), **Faithfulness**, **Citation coverage**, **Precision / Recall / F1 / AUROC** on labelled data, **Latency & cost**, **Reliability score**.

Planned stack in the report: React (+TS), FastAPI, OpenAI/Ollama, claim extraction + NLI + LLM-judge, embeddings + vector DB, PostgreSQL, structured traces.

## 3. Current architecture (after Phase 3, 2026-11-30)

```
Browser extension ──┐
                    ├──► FastAPI /api/v1/evaluate ──► EvaluationPipeline
Web dashboard ──────┘           /api/v1/prompt/optimize     1. ClaimAnalyzer   (LLM) claims + prompt type + relevance + toxicity
                                /health                      2. EvidenceRetriever     Wikipedia extracts + Google Fact Check (parallel, cached)
                                                             3. ClaimVerifier   (LLM) supported / contradicted / unclear + cited evidence
                                                             4. scoring.py            faithfulness, hallucination rate, citation coverage,
                                                                                      safety -> reliability score + risk
                                                             + PIIDetector (regex) + policy_engine (regex rules: flag/warn/block)
LLMClient: Gemini (default gemini-3.5-flash-lite, with fallbacks) -> backup provider Groq (openai/gpt-oss-120b) ; OpenAI / Ollama also supported
Storage: SQLAlchemy -> SQLite locally / Postgres (Neon) in production: traces, trace_claims, policies (PII masked)
```

- Every evaluation is stored as a trace (PII-masked) -> `/traces`, `/stats`; policies are stored server-side (`/policies`). The current dashboard/extension still keep their own localStorage logs until the Phase 4/5 redesign.
- Extension ↔ dashboard handoff via a compressed URL-hash payload.
- Measured quality (40 labelled cases, `eval/`): risk accuracy 100%, hallucination precision/recall/F1 1.00, mean latency 4.3 s (Gemini). Groq as main: 95%, F1 0.89. Failover Gemini->Groq verified live.

### Key files

| Path | Notes |
|---|---|
| `app/main.py` | FastAPI app, CORS, request-ID/latency middleware, error handlers, `/health`. |
| `app/core/config.py` | Settings from env / `.env` (see `.env.example`). |
| `app/core/dependencies.py` | Singleton wiring of LLM client, retriever, pipeline. |
| `app/api/v1/routes/evaluate.py` | `POST /evaluate`, `POST /prompt/optimize`. |
| `app/models/api.py` | Pydantic request/response contract. |
| `app/services/llm_client.py` | OpenAI-compatible client for gemini/groq/openai/ollama; model fallback, retries, JSON parsing. |
| `app/services/evaluation_pipeline.py` | analyze → retrieve → verify → score. |
| `app/services/verification/` | `analyzer.py`, `evidence.py`, `verifier.py`, `scoring.py` (formula documented in file), `types.py`. |
| `app/services/detectors/pii_detector.py` | Regex PII (email, phone, SSN, card) with masking. |
| `app/services/policy_engine.py` | Custom regex policies. |
| `app/db/` | `database.py` (engine from DATABASE_URL), `models.py` (traces, trace_claims, policies), `repository.py` (queries, stats). |
| `app/api/v1/routes/traces.py` | `/traces`, `/stats`, `/policies`. |
| `eval/` | `cases.json` (40 labelled cases), `run_eval.py` (P/R/F1, confusion matrix), `results/`. |
| `frontend/src/` | React + react-router dashboard: `App.jsx` (shell/routes), `pages/` (Analyze, History, TraceDetail, Insights, Policies, Settings), `components/ResultView.jsx` (marked-up answer + margin notes), `api/client.js`, `lib/`, `styles.css` (design tokens). |
| `chrome-extension/contentScript.js` | ~3000 lines: extraction, overlay, realtime policy, masking, optimizer (redesign in Phase 5). |
| `tests/` | Unit (scoring, pipeline with fake LLM, PII), contract and failure-mode tests. |

### API contract

`POST /api/v1/evaluate` — body `{prompt, response, policies?, source?, platform?, store?, use_saved_policies?}` → `{relevance_score, alignment_note, summary{risk_level, confidence}, detectors{hallucination, toxicity, pii, fact_check{score, status, mode, sources[], reasoning, claims[{claim, verdict, confidence, basis, quote, explanation, sources[], cited_sources[]}], references[]}}, policy_results[], reliability{score, faithfulness, hallucination_rate, citation_coverage, safety, claims_checked, supported, contradicted, unclear, prompt_type, verdict, reasons[]}, meta{latency_ms, request_id, llm_provider, llm_model, llm_calls[], degraded, warnings[], trace_id}}`.

Also: `GET /traces` (filters: risk, source, model, q, flagged), `GET/DELETE /traces/{id}`, `GET /stats?days=`, `GET/POST /policies`, `PATCH/DELETE /policies/{id}`, `GET /health`.

## 4. Known problems (original audit, 2026-11-30 — scoring/LLM items fixed in Phases 1–2, see CLAUDE.md)

**Blocking / correctness**
- `/evaluate` crashed with HTTP 500 whenever Google Fact Check returned a source (schema only allowed `wikipedia|news`). *Patched — see CLAUDE.md.*
- 3 of 15 tests fail (test fakes don't accept the newer `policies` arg).
- Depends on a local Ollama — impossible to deploy or share with teammates.
- `bart-large-mnli` (~1.6 GB) + torch + sentence-transformers → too heavy for free hosting tiers, slow cold start.

**Scoring is not trustworthy** (seen in `design/screenshots/v1-hackathon/`)
- "Elon Musk is the CEO of Tesla" → **contradicted** (a PolitiFact review of an unrelated Musk quote was matched to the claim).
- "Earth has two moons" → **unclear** instead of contradicted.
- Overall status **"Unverified"** while the fact score shows **79%** — label and number disagree; overlay text says "contradictions were detected" under an "Unverified" label.
- **Confidence ignores the fact-check entirely** (`0.5·(1−halluc) + 0.3·(1−tox) + 0.2·(1−pii)`).
- Without Ollama, hallucination = 1 − (word overlap between prompt and response) → correct answers using new words get flagged.
- "Creative mode" triggers on any prompt containing *write / describe / story* → skips hallucination checks for many factual prompts.
- Fact-check `sources` badge list (Wikipedia, NewsAPI, DuckDuckGo, Knowledge Graph…) is **static decoration**, not what was actually queried.
- Two different numbers for the same input: dashboard 50% confidence / 79% fact; overlay 53% / 71%.

**Product / engineering**
- No persistence, no traces, no trends/alerts — the core "Observe" and "Improve" promises of the report are missing.
- Tailwind loaded from CDN script (dev-only), one giant component, no routing.
- Extension: hard-coded `localhost` URLs, `<all_urls>` host + content-script permissions (Web Store review risk), 3000-line content script, popup shows nothing useful until a chat page is analysed.
- ~2,200 files of `frontend/node_modules` are committed to git.
- Naming split: "SafeNet AI" in code vs "VeriL" in report.

## 5. Target (final-year version)

- Cloud LLM via API key (provider-agnostic client) instead of Ollama; lightweight deploy image.
- Claim-level pipeline with consistent, explainable scoring matching the report's metrics.
- Persisted traces (PostgreSQL) → trace explorer, trends, alerts.
- Redesigned dashboard + extension (see `design.md`, `design_system.md`).
- Deployed: backend + DB + dashboard on free/cheap hosting; extension publishable on Chrome Web Store.
- One-command local setup for teammates.

## 6. Running locally (current)

```powershell
# one-time: copy .env.example to .env and set LLM_PROVIDER + LLM_API_KEY
# backend (from repo root)
.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload --reload-dir app
# dashboard
npm --prefix frontend run dev -- --port 5180
# extension: chrome://extensions → Developer mode → Load unpacked → chrome-extension/
```

## 7. Companion docs

- `CLAUDE.md` — changelog of what we changed and why (most frequently updated).
- `design.md` — design decisions log + screenshots index.
- `design_system.md` — tokens, type, components.

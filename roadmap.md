# VeriL Roadmap (final-year build)

> Written 2026-11-30 after testing with Ollama (`llama3:8b`) running. Evidence: `design/tools/probe_cases.py`, `design/screenshots/v1-hackathon-ollama/`.

## 1. Test results with Ollama ON (9 labelled cases)

| Case | Expected risk | Got | Problem |
|---|---|---|---|
| "Capital of France is Paris" | low | low ✅ | but fact-check = **contradicted** ❌ |
| "Hamlet by Shakespeare" | low | low ✅ | fact-check = **contradicted** ❌ |
| "Earth has two moons" | high | **medium** ❌ | LLM judge says "entirely fictional" (100) but risk caps at medium; fact-check = *unclear/partially verified* |
| "WWII ended in 1962" | high | **medium** ❌ | same cap |
| Musk CEO + two moons | medium | **low** ❌ | fact-check found the contradiction, risk ignored it |
| email + phone in answer | high | **low** ❌ | PII risk only triggers at >2 items |
| toxic insult | high | high ✅ | |
| "Describe photosynthesis" | low | low ✅ | but hallucination check **skipped** ("describe" = creative) |
| off-topic answer | medium | medium ✅ | |

**Accuracy: 5/9 on risk; fact-check verdict right on ~1/6.** 10–30 s per request.

## 2. Root causes

1. **Fact checker compares claims against source *titles* only**, not article text, and any single source flagged by NLI as contradicting wins → true facts become "contradicted" (fact_checker.py `_check_claim`).
2. **Hard-coded demo hacks** in the fact checker ("new delhi", "elon musk" + "tesla" boosts, a demo KB of ~10 facts). Works for the demo sentences only.
3. **Risk formula ignores fact-check** and caps hallucination at *medium*; PII needs 3+ items to matter (evaluation_pipeline.py).
4. **"Confidence" means two things**: overall confidence vs. per-claim support. Contradicted claims show *low* confidence (0.30), which reads as "unsure".
5. **Creative-mode keyword list** (write/describe/story…) disables hallucination checks on factual prompts.
6. **Slow**: 2 Ollama calls + NLI + 4–6 web APIs per claim, all sequential.
7. **Heavy**: torch + bart-large-mnli (~1.6 GB) + local Ollama → can't deploy on free hosting or set up easily on teammates' laptops.
8. **Extension overlay freezes the page** during analysis (page couldn't render for 30 s+ in automated test).
9. Plus (from earlier audit): no persistence/traces, hard-coded localhost URLs, 3 failing tests, node_modules in git, SafeNet/VeriL naming split.

The good news: **the LLM judge's explanations are correct** ("Earth has only one moon…", "WWII ended 2 Sep 1945"). The architecture is sound; the scoring glue is what's broken.

## 3. Target architecture

```
Extension (side panel) ─┐                           ┌─ LLM provider (Gemini / Groq / OpenAI / Ollama-local) via one interface
Dashboard (React) ──────┼─► FastAPI /api/v1 ───────►├─ Claim extractor (1 LLM call → JSON list of atomic claims)
                        │   evaluate, traces,        ├─ Evidence retriever (Wikipedia full extract + Google Fact Check + web search), parallel, cached
                        │   stats, policies, keys    ├─ Verifier (LLM judge per claim w/ evidence → supported/contradicted/unclear + quote)
                        │                            ├─ Safety: PII (regex+), toxicity (LLM), policies (regex)
                        │                            └─ Scorer → reliability score + risk + explanation
                        └──────────────────────────► PostgreSQL (traces, claims, evidence, policies, users)
```

### Scoring (matches report Table 3.2)
- **Hallucination rate** = contradicted claims / checked claims
- **Faithfulness** = supported / checked
- **Citation coverage** = claims with ≥1 relevant source / all claims
- **Reliability score (0–100)** = 100 × (0.5·faithfulness + 0.2·coverage + 0.3·safety) − penalties; any contradicted claim, toxicity ≥ 0.5, or any SSN/card PII ⇒ **High** risk.
- **Eval harness**: 60–100 labelled cases (TruthfulQA/HaluEval-style + our own) → precision, recall, F1 printed by a script. This is your viva evidence.

## 4. Phases & time estimate

**Status (2026-11-30):** Phase 0 ✅ · Phase 1 ✅ (+ Groq backup) · Phase 2 ✅ (risk accuracy 100%, F1 1.00 on 40 cases) · Phase 3 ✅ (SQLite/Postgres traces, stats, policies; auth deferred to Phase 6) · Phase 4 ✅ (dashboard redesign, 6 pages, light/dark/mobile) · next: Phase 5 extension

Estimates assume **I write most of the code with you reviewing/testing ~2–3 h/day**. Team-only part-time work would be roughly 2×.

| # | Phase | Main outputs | Time |
|---|---|---|---|
| 0 | **Cleanup** | remove node_modules from git, rename → VeriL, fix 3 tests, `.env.example`, one-command setup script | 1–2 days |
| 1 | **LLM provider layer** | `LLMClient` interface: Gemini/Groq (cloud) + Ollama (offline demo); drop torch/bart; parallel calls; target < 6 s | 3–4 days |
| 2 | **New claim pipeline + scoring** | claim extractor, evidence retriever (full text), LLM verifier, new scorer, remove demo hacks, eval set + metrics script | 5–7 days |
| 3 | **Persistence & API** | Postgres (Neon) via SQLAlchemy; traces/claims/evidence tables; `/traces`, `/stats`, policies server-side; simple API-key auth | 3–4 days |
| 4 | **Dashboard redesign** | new design system, Tailwind build, pages: Analyze, History (trace explorer), Trace detail, Insights (trends), Policies, Settings | 6–8 days |
| 5 | **Extension redesign** | Chrome side panel, small launcher pill, popup = status + settings, configurable API URL, fix freeze, split 3k-line script, narrow permissions | 5–7 days |
| 6 | **Deploy & publish** | Docker backend on Render/Railway, Neon DB, Vercel dashboard, Chrome Web Store listing (privacy policy, screenshots) | 2–3 days (+ store review 3–7 days) |
| 7 | **Docs & demo** | README, architecture diagrams, updated report chapters (implementation, results with metrics), demo video | 2–3 days |

**Total: ~4–5 weeks of focused work (≈ 30–38 working days), ~6–8 weeks at a relaxed college pace.**
MVP you can already demo after Phase 2 (≈ 2 weeks): accurate scoring with a cloud API on the old UI.

## 5. Decisions needed from the team

1. **Cloud LLM provider** — Gemini (generous free tier, good JSON mode) or Groq (fastest, free tier) — keep Ollama as the offline option either way.
2. **Accounts?** — none (single shared deploy), simple API keys, or real login (adds ~3 days).
3. **Web Store** — needs a $5 one-time developer account owned by one team member.
4. **Name** — confirm "VeriL" everywhere.

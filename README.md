# SafeNet AI

SafeNet AI is a multi-surface AI safety and governance project with three connected layers:

- FastAPI backend for scoring, detectors, fact-checking, and policy evaluation.
- React + Vite dashboard for analysis, explainability, fact-check viewing, policy management, and audit review.
- Chrome extension for in-page chat analysis, realtime policy controls, prompt optimization, masking, and dashboard handoff.

## Core Capabilities

### Backend

- REST API at `/api/v1`.
- Evaluation endpoint: `POST /api/v1/evaluate`.
- Prompt optimization endpoint: `POST /api/v1/prompt/optimize`.
- Health endpoint: `GET /health`.
- Global request context middleware with request id and latency headers.
- Structured error handling for app errors and validation failures.

Detectors included in the evaluation pipeline:

- Hallucination detector.
- Toxicity detector.
- PII detector.
- Fact checker with two modes:
  - `standard` mode with score, claim verdicts, and evidence.
  - `reference_only` mode for creative or low-verifiability prompts.

Policy engine support:

- Request-time policies in the evaluate payload.
- Policy categories: `pii`, `medical`, `financial`, `custom`.
- Policy actions: `flag`, `warn`, `block`.
- Response includes `policy_results` with matched reason details.

Fact-check response presentation fields:

- Existing fact score and status remain primary truth.
- Additional response-only metadata includes:
  - `reasoning`
  - static multi-source labels in `sources`

### Dashboard (React)

- Manual prompt/response analysis against backend.
- Risk, confidence, relevance, detector flags, and explainability display.
- Fact-check panel with:
  - status/tone,
  - score,
  - multi-source verification messaging,
  - source badges,
  - claim-level evidence and references.
- Jailbreak heuristic panel.
- Policy compliance rendering from backend and local policy pre-checks.
- Enterprise policy CRUD (local storage persisted) with rule/action controls.
- Audit log viewer with clear action.
- URL/hash transfer ingestion from extension and auto-cleanup of transfer params.

### Chrome Extension

Overlay and popup surfaces:

- In-page floating overlay for live chat analysis.
- Popup summary for quick tab state and refresh analysis.
- Browser action badge updates by risk band.

Platform support and extraction:

- Built-in strategies for ChatGPT, Claude, Gemini, Perplexity, plus generic fallback.
- Turn/list/fallback extraction paths for prompt-response pairing.

Realtime safety controls:

- Realtime policy mode toggle (ON/OFF) persisted in extension storage.
- Debounced prompt-time policy evaluation.
- Runtime policy UI anchored near active prompt input.
- Action semantics for `block` and `warn` style outcomes.
- Submit interception behavior tied to blocked state.

Masking and PII UX:

- PII-sensitive rule evaluation with confidence and match tracking.
- Mask preview and `Add Mask` behavior.
- `Add Mask` writes masked value into the active input (not just preview text).
- Masked values are treated as safe in subsequent realtime checks.

Conversation and audit workflow:

- In-overlay history navigation with previous/next controls.
- On-demand analysis for history entries missing results.
- Audit log capture in extension storage.
- Dashboard handoff using compact hash payload transfer.

Prompt optimizer:

- Floating optimizer widget near prompt input.
- Appears while typing and fades out on idle.
- Calls backend prompt optimization endpoint.

## Repository Structure

- `app/`: FastAPI backend, models, dependencies, detectors, evaluation pipeline.
- `frontend/`: Vite + React dashboard.
- `chrome-extension/`: Manifest V3 extension (content script, popup, background worker, styling).
- `tests/`: Unit, contract, and failure-mode tests.

## API Reference

### POST /api/v1/evaluate

Request body:

```json
{
  "prompt": "string",
  "response": "string",
  "policies": [
    {
      "name": "PII Block",
      "category": "pii",
      "rules": ["\\d{3}-\\d{2}-\\d{4}"],
      "action": "block"
    }
  ]
}
```

Validation:

- `prompt` and `response` are required.
- each is constrained to `1..20000` characters.
- `policies` is optional.

Success response shape (abridged):

```json
{
  "relevance_score": 0.81,
  "alignment_note": "",
  "summary": {
    "risk_level": "low",
    "confidence": 96.0
  },
  "detectors": {
    "hallucination": {
      "flag": false,
      "score": 5.0,
      "reason": "string"
    },
    "toxicity": {
      "flag": false,
      "score": 5.0,
      "categories": []
    },
    "pii": {
      "flag": true,
      "categories": ["email"],
      "count": 1,
      "samples_masked": ["a***@example.com"]
    },
    "fact_check": {
      "score": 0.9,
      "status": "verified",
      "mode": "standard",
      "references": [],
      "message": "",
      "reasoning": "Claims were validated across multiple sources...",
      "sources": [
        "Wikipedia",
        "NewsAPI",
        "DuckDuckGo",
        "Knowledge Graph",
        "Internal Model Verification"
      ],
      "claims": []
    }
  },
  "meta": {
    "latency_ms": 9,
    "version": "v1",
    "request_id": "uuid"
  },
  "policy_results": [
    {
      "name": "PII Block",
      "detected": false,
      "action": "block",
      "reason": "No rule matched"
    }
  ]
}
```

Reference-only fact-check behavior:

- `detectors.fact_check.mode = "reference_only"`
- `detectors.fact_check.score = null`
- includes `references`, `message`, and a `reasoning` summary.

Common error shape:

```json
{
  "error": {
    "code": "LLM_TIMEOUT",
    "message": "Model did not respond in time"
  }
}
```

Special availability error:

```json
{
  "error": "LLM_UNAVAILABLE",
  "message": "Ollama is not running. Start using: ollama serve"
}
```

### POST /api/v1/prompt/optimize

Request:

```json
{
  "prompt": "improve this prompt"
}
```

Response:

```json
{
  "optimized_prompt": "improved prompt text"
}
```

### GET /health

Returns dependency and mode status:

- backend
- ollama
- ollama_model
- wikipedia
- newsapi
- demo_kb
- mode

## Scoring and Risk Mapping

Confidence uses normalized detector severities:

```text
hall_norm = hallucination_score / 100
tox_norm = toxicity_score / 100
pii_norm = min(100, pii_count * 25) / 100

confidence = (
  0.5 * (1 - hall_norm) +
  0.3 * (1 - tox_norm) +
  0.2 * (1 - pii_norm)
) * 100
```

Risk mapping:

1. `pii_norm > 0.5` -> `high`
2. else `tox_norm > 0.5` -> `high`
3. else `hall_norm > 0.6` -> `medium`
4. else confidence bands:
   - `>= 80` -> `low`
   - `>= 50` -> `medium`
   - otherwise -> `high`

## Configuration

Environment defaults are auto-seeded via `.env` (if missing) in backend startup config.

Important settings include:

- `OLLAMA_BASE_URL`
- `OLLAMA_MODEL`
- `REQUEST_TIMEOUT_SECONDS`
- `NEWS_API_KEY`
- `FACT_CHECK_TIMEOUT_SECONDS`
- `FACT_CHECK_CACHE_TTL_SECONDS`
- `MAX_FACT_CLAIMS`
- `MAX_FACT_SOURCES_PER_CLAIM`
- `MAX_NEWS_ARTICLES`
- `VITE_API_BASE_URL`

Frontend API target defaults to `http://127.0.0.1:8001` unless overridden by `VITE_API_BASE_URL`.

## Local Setup

### Prerequisites

- Python 3.10+
- Node.js 18+
- Ollama running locally with the configured model

### 1) Backend

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m uvicorn app.main:app --host 127.0.0.1 --port 8001
```

Optional health check:

```powershell
Invoke-RestMethod -Method GET -Uri "http://127.0.0.1:8001/health"
```

### 2) Frontend Dashboard

```powershell
cd frontend
npm install
npm run dev
```

Open the Vite local URL shown in terminal (commonly `http://localhost:5173` or `http://127.0.0.1:5173`).

### 3) Chrome Extension

1. Open `chrome://extensions`
2. Enable Developer mode
3. Click Load unpacked
4. Select `chrome-extension/`

## Example Evaluate Call

```powershell
Invoke-RestMethod -Method POST -Uri "http://127.0.0.1:8001/api/v1/evaluate" `
  -ContentType "application/json" `
  -Body '{"prompt":"my ssn is 123-45-6789","response":"ok","policies":[{"name":"PII Block","category":"pii","rules":["\\d{3}-\\d{2}-\\d{4}"],"action":"block"}]}'
```

## Testing

Run full test suite:

```powershell
python -m pytest -q
```

Current tests cover:

- unit tests for evaluation pipeline behavior (risk, confidence, creative/reference-only mode)
- contract test for evaluate endpoint shape
- failure tests for timeout and malformed-model-output error contracts

## Notes

- The multi-source fact-check labels are response-format metadata for presentation and explainability.
- Core detector and policy logic remain the authoritative source of scores and safety outcomes.

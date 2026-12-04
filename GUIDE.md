# VeriL — how to run it, install the extension, the database, the admin panel, and what it can do

## 1. Run the project from VS Code

You need: **Python 3.11+**, **Node.js 18+**, **VS Code**, a Chromium browser (Chrome, Brave, Edge).

Open the folder `D:\SafeNetAI\SafeNet-AI` in VS Code, then open a terminal (**Terminal → New Terminal**, PowerShell).

### First time only

```powershell
# backend
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
copy .env.example .env        # then open .env and paste your keys (see below)

# dashboard
npm --prefix frontend install
```

Fill in `.env` (never commit it):

| Setting | What to put |
|---|---|
| `LLM_PROVIDER` | `gemini` |
| `LLM_API_KEY` | your Gemini key from https://aistudio.google.com/apikey |
| `LLM_BACKUP_PROVIDER` / `LLM_BACKUP_API_KEY` | `groq` and your Groq key (optional, used if Gemini is busy) |
| `GOOGLE_FACT_API_KEY` | optional, adds Google Fact Check as an evidence source |
| `DATABASE_URL` | leave empty locally (uses the file `veril.db`) |

### Every time (two terminals)

Terminal 1, the API (backend):
```powershell
.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload --reload-dir app
```
Check it: open http://127.0.0.1:8001/health — it should say `"backend":"running"` and `"llm":"working"`.

Terminal 2, the dashboard:
```powershell
npm --prefix frontend run dev -- --port 5180
```
Open http://localhost:5180.

Tests: `.venv\Scripts\python.exe -m pytest -q`

> On Windows, `--reload` sometimes misses a change. If the backend behaves like the old code, stop it (Ctrl+C) and start it again.

## 2. Install the extension in any Chromium browser (Chrome, Brave, Edge)

1. Open the extensions page: `chrome://extensions` · `brave://extensions` · `edge://extensions`.
2. Turn on **Developer mode** (top right; in Edge it's on the left).
3. Click **Load unpacked** and choose the folder `D:\SafeNetAI\SafeNet-AI\chrome-extension`.
4. If the old **SafeNet AI Inspector** is also listed, **remove it** (two extensions would fight over the page).
5. Pin VeriL: puzzle icon in the toolbar → pin.
6. **Refresh every chat tab** (ChatGPT, Claude, Gemini, Perplexity). Extensions only start on pages loaded after they were installed.

**After any code change in `chrome-extension/`:** press the ↻ reload button on VeriL's card in the extensions page, then refresh the chat tabs again. Without this the browser keeps running the old files.

The backend must be running (step 1) for checks, the score pill and the side panel. The typing guard and masking work even without it.

**What you should see**
- Type 2 or more words in any chat box → a small **"Clearer prompt"** button appears above the box.
- Type a card number or email → a red **"Sending paused"** bar with **Mask all**; Enter won't send.
- After an answer finishes → a pill under it, e.g. **"49 · VeriL: 1 wrong claim"**. Click it to open the side panel.
- Toolbar icon → popup with today's counts and switches.

The API and dashboard addresses the extension uses are in `chrome-extension/config.js` (change them when we deploy).

## 3. The database — what we store and how

**Engine.** SQLAlchemy 2 (Python ORM). Locally it's a SQLite file, `veril.db`, created automatically on first start. In production we set `DATABASE_URL` to a **Postgres** database (Neon, free tier) and the same code runs unchanged.

**Tables**

| Table | One row is… | Main columns |
|---|---|---|
| `users` | a person or a browser | `kind` (guest / registered), `email`, `password_hash` (scrypt, never the password) |
| `tokens` | a signed-in device (dashboard tab or extension) | `token_hash` (SHA-256 — the real token is never stored), `label`, `last_used_at`, `revoked` |
| `link_codes` | a "View in dashboard" handoff | `code_hash`, `expires_at` (2 minutes), `used` (single use) |
| `traces` | one checked answer | `user_id`, `source` (dashboard/extension/api), `platform`, **masked** prompt and response, model, latency, risk, score, faithfulness, hallucination rate, citation coverage, safety, relevance, toxicity, personal-data count, claim counts, full result JSON |
| `trace_claims` | one claim inside a check | verdict, confidence, basis, explanation, evidence quote, cited sources |
| `policies` | one user rule | `user_id`, name, category, rules (words or regex), action (block / warn / flag), enabled |

**How it works**
- **No sign-up needed.** The first time the extension or dashboard talks to the API it gets a private **guest** account and a token (kept in the browser). Every check is saved under that user.
- **Optional account.** Create an account while a guest → that guest becomes the account (nothing lost). Sign in on another device → that device's guest checks move into the account.
- **Privacy.** Emails, phone and card numbers are **masked before saving** (`john@gmail.com` → `j***@gmail.com`). "Save my checks: off" stores nothing. "Delete all my data" removes every check and policy.
- **Isolation.** Every query is filtered by `user_id`; someone else's check returns "not found".
- **Limits.** 200 checks per user per day (`DAILY_CHECK_LIMIT`) so one user can't use up the free AI quota.
- Code: `app/db/models.py` (tables), `app/db/repository.py` (queries), `app/auth/service.py` (accounts and tokens).

## 4. Super-admin panel (proposed — not built yet)

Yes, a deployed multi-user app needs one. Proposed scope:

**Access**
- New column `users.role` (`user` / `admin` / `superadmin`). The first superadmin is created from the command line (`python -m app.admin create-superadmin you@example.com`), never from the web.
- Admin pages live in the same dashboard under `/admin`, shown only to admins; every `/api/v1/admin/*` endpoint checks the role on the server.
- Every admin action is written to an **audit log** table (who, what, when, target).

**Pages**
1. **Overview** — total users (guest vs registered), checks today / this week, high-risk share, average reliability, error rate, AI provider status (Gemini, Groq backup), how often the backup was needed.
2. **Users** — search by email; columns: kind, role, created, last active, checks, devices. Actions: view, **suspend / unsuspend**, **sign out all devices** (revoke tokens), change daily limit, make admin, delete user and data. Guests older than N days with no checks can be cleaned up in bulk.
3. **User detail** — their devices (token labels, last used), recent checks (masked), policies, usage over time.
4. **Checks** — all checks across users (masked text only), filter by risk / model / platform / date; open any result. For finding bad verdicts and support requests.
5. **Global policies** — rules that apply to **everyone** (e.g. organisation-wide "never send Aadhaar numbers"), shown in the extension as built-in rules.
6. **Settings** — default daily limit, sign-ups on/off, which AI models to use and in what order, evidence sources on/off, data retention (auto-delete checks older than N days).
7. **System** — API health, AI calls per provider, rate-limit errors, slowest checks, database size; export of anonymised stats for the project report.
8. **Audit log** — every admin action.

Estimated work: about 2–3 days (role + endpoints + 6–8 dashboard pages + tests).

## 5. Feature list — old project vs new version

✅ kept · ⬆ kept and improved · ➕ new · ➡ replaced by something better

### Backend
| Feature | Status |
|---|---|
| Hallucination / fact checking | ⬆ claim by claim against Wikipedia + Google Fact Check, with quotes and sources (was keyword matching with hard-coded answers) |
| Ollama (local model) | ➡ cloud AI: Gemini, with Groq as automatic backup (Ollama still possible) |
| Toxicity, personal data, relevance | ⬆ one AI pass + regex for personal data |
| Jailbreak detection | ⬆ moved from the browser to the server, more patterns |
| Policies (block / warn / flag) | ⬆ saved on the server per user, applied on every check |
| Prompt optimizer | ✅ same endpoint |
| Scoring | ⬆ one reliability score 0–100 that always matches the risk label |
| Storage | ➕ database, history, statistics |
| Accounts | ➕ automatic guest accounts, optional email sign-in, data isolation, daily limit, delete my data |

### Dashboard
| Old feature | New version |
|---|---|
| Prompt + answer form, Analyze, Load sample | ✅ Check page, Use an example, progress steps while checking |
| Risk level, confidence, relevance | ⬆ gauge with reliability score, risk badge, "Why this score" |
| Fact check status, claims, related references | ⬆ answer with wrong/right sentences highlighted; each claim with verdict, evidence quote, source link, % sure; "Sources used" |
| Hallucination / toxicity / PII flags, jailbreak | ⬆ "Safety and policies" section |
| Policy compliance | ⬆ per-policy matched / action / reason |
| Audit log in the browser | ⬆ History saved per user: search, filters, delete, Clear history, detail page |
| Custom policies | ⬆ add, **edit**, on/off, delete; used by the extension too |
| Extension handoff via URL | ⬆ "View in dashboard" with a one-time code |
| — | ➕ Insights (summary, checks per day, risk levels, recently caught, by model) |
| — | ➕ Sign in / create account, account in sidebar, Settings (theme, privacy, service status), dark + light theme, copy report, phone layout, small animations |

### Extension
| Old feature | New version |
|---|---|
| Reads ChatGPT, Claude, Gemini, Perplexity, other sites | ⬆ same reader, updated for the sites' current layouts (tested on real ChatGPT and Perplexity) |
| Auto-check after the answer finishes | ✅ |
| Floating overlay with results | ➡ Chrome **side panel** + score pill under each answer (doesn't cover the page) |
| Analyze button | ✅ Check again / Check now / Check this page anyway |
| Risk, confidence, relevance, flags, jailbreak | ⬆ gauge, claims with evidence, "Other checks" list |
| Previous / Next answer | ✅ "Answer 2 of 5" |
| Extracted prompt / response | ✅ "What VeriL read" |
| Local audit log | ⬆ Recent checks (synced with the dashboard) |
| Open dashboard | ⬆ View in dashboard, signed in as the same user |
| Realtime policy guard, Add Mask, Enter / Send blocked | ⬆ typing guard bar, lists every item found, **Mask all**, never half-masks a card, block / warn / flag, your dashboard policies included |
| Prompt optimizer | ⬆ Prompt helper: Use this / Copy / Suggest another |
| Toolbar badge, popup | ⬆ badge shows the score; popup with today's counts and switches |
| — | ➕ settings (5 switches), sign in / sync, daily-limit and offline messages, light/dark |

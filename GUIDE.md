# VeriL — how to run it, install the extension, the database, the admin panel, and what it can do

## 1. Run the project from VS Code

You need: **Python 3.11+**, **Node.js 18+**, **Git**, **VS Code**, a Chromium browser (Chrome, Brave, Edge), and a free Gemini key (https://aistudio.google.com/apikey).

> **Just want to use it?** Open https://veril-26.vercel.app. Nothing to install. (The free API server sleeps when idle; the first visit takes about a minute.)

### First time only

New teammate? Get the code first:
```powershell
git clone https://github.com/Samyak26K/promptpolice.git
cd promptpolice
```
Open that folder in VS Code (**File → Open Folder**), then **Terminal → New Terminal** (PowerShell) and run:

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
| `DATABASE_URL` | leave empty locally (uses the file `veril.db`). The project owner's `.env` points at Neon; teammates should **not** share that URL, use their own empty/local DB |
| `GOOGLE_CLIENT_ID` | optional, shows "Continue with Google" (the origins `http://localhost` and `http://localhost:5180` must be allowed in Google Cloud) |

Make yourself a super admin on your local database (asks for a password):
```powershell
.venv\Scripts\python.exe -m app.admin create-superadmin you@example.com
```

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

The API and dashboard addresses the extension uses are in `chrome-extension/config.js`. In git they point at the **live** site (`https://veril.onrender.com`, `https://veril-26.vercel.app`). To work against your local backend, change them to `http://127.0.0.1:8001` and `http://localhost:5180`, reload the extension, and **change them back before committing**.

### Signing in is shared between the dashboard and the extension (same browser)

| You do | What happens |
|---|---|
| Sign in on the dashboard (email or Google) | the extension signs in to the same account within a few seconds |
| Sign in in the side panel | any open dashboard tab switches to that account; a dashboard opened later catches up |
| Sign out on either side | both go back to guest mode |
| Settings → **Sign out everywhere** | every browser, computer and extension signed in to the account is signed out (`POST /auth/logout-all`) |
| Different browsers / computers | stay independent (like Gmail); use Sign out everywhere |

How: `chrome-extension/content/bridge.js` runs only on dashboard pages (`https://veril-26.vercel.app`, `http://localhost:5180`) and passes `window.postMessage` events between the page (`frontend/src/lib/extensionSync.js`, used by `lib/auth.jsx`) and the extension's background script. **Tokens never cross over:** to sign the other side in we hand it a one-time link code (2 minutes, single use, same as "View in dashboard"), and each side gets its own token. Each side stores `veril.authAt` (time of its last sign-in/out); when a dashboard page loads it says "hello" and the side that changed last wins. A new dashboard address must be added to `matches` in `manifest.json` and to `DASHBOARD_TABS` in `background.js`. Tested with `design/tools/sync_test.mjs` (8/8).

## 3. The database — what we store and how

Full explanation with a diagram: **[DATABASE.md](DATABASE.md)**.

**Engine.** SQLAlchemy 2 (Python ORM). Locally it's a SQLite file, `veril.db`, created automatically on first start. In production we set `DATABASE_URL` to a **Postgres** database (Neon, free tier) and the same code runs unchanged.

**Tables**

| Table | One row is… | Main columns |
|---|---|---|
| `users` | a person or a browser | `kind` (guest / registered), `email`, `password_hash` (scrypt, never the password), `role` (user / admin / superadmin), `suspended`, `daily_limit` |
| `tokens` | a signed-in device (dashboard tab or extension) | `token_hash` (SHA-256 — the real token is never stored), `label`, `last_used_at`, `revoked` |
| `link_codes` | a "View in dashboard" handoff | `code_hash`, `expires_at` (2 minutes), `used` (single use) |
| `traces` | one checked answer | `user_id`, `source` (dashboard/extension/api), `platform`, **masked** prompt and response, model, latency, risk, score, faithfulness, hallucination rate, citation coverage, safety, relevance, toxicity, personal-data count, claim counts, full result JSON |
| `trace_claims` | one claim inside a check | verdict, confidence, basis, explanation, evidence quote, cited sources |
| `policies` | one rule | `user_id`, name, category, rules (words or regex), action (block / warn / flag), enabled, `is_global` (set by an admin for everyone) |
| `audit_log` | one admin action | who, what, target, details, time |
| `app_settings` | one service setting | key, value (new accounts on/off, default daily limit, retention, save checks) |

**How it works**
- **No sign-up needed.** The first time the extension or dashboard talks to the API it gets a private **guest** account and a token (kept in the browser). Every check is saved under that user.
- **Optional account.** Create an account while a guest → that guest becomes the account (nothing lost). Sign in on another device → that device's guest checks move into the account.
- **Privacy.** Emails, phone and card numbers are **masked before saving** (`john@gmail.com` → `j***@gmail.com`). "Save my checks: off" stores nothing. "Delete all my data" removes every check and policy.
- **Isolation.** Every query is filtered by `user_id`; someone else's check returns "not found".
- **Limits.** 200 checks per user per day (`DAILY_CHECK_LIMIT`) so one user can't use up the free AI quota.
- Code: `app/db/models.py` (tables), `app/db/repository.py` (queries), `app/auth/service.py` (accounts and tokens).

**Schema changes (Alembic).** The backend brings the database up to date on every start (`migrations/versions/`). A brand-new database (e.g. Neon) gets all tables from the migrations. To change the schema: edit `app/db/models.py`, then
```powershell
.venv\Scripts\python.exe -m alembic revision --autogenerate -m "describe the change"
```
check the new file in `migrations/versions/`, restart the backend. GitHub Actions fails if the models and migrations ever disagree.

**Live smoke test (whole system, every role).** With the backend running:
```powershell
$env:VERIL_SUPER_EMAIL="you@example.com"; $env:VERIL_SUPER_PASSWORD="your password"
.venv\Scripts\python.exe tests\live\smoke.py            # add --base https://your-api for the deployed server
```
39 checks: guest check + history + policies, two users who can't see each other's data, password change, super admin creates an admin, admin suspends a user and can't touch the super admin, audit log. It deletes its test accounts afterwards. Run it again after deploying.

**Accuracy evaluation.** `.venv\Scripts\python.exe eval\run_eval.py --delay 2` runs the labelled cases in `eval/cases.json` (101) and saves a report in `eval/results/`.

**Automatic checks (CI).** Every push to `main` runs the backend tests with coverage, the migration check and the dashboard build on GitHub (Actions tab). Coverage locally: `.venv\Scripts\python.exe -m pytest -q --cov=app`.

## 4. Admin panel (built)

**Two roles, one panel** (Dashboard → **Admin** in the sidebar, only visible to admins):

| | Admin | Super admin |
|---|---|---|
| Overview (users, checks, risk, AI providers, sites) | ✅ | ✅ |
| Users: search/filter, open a user, see devices and checks | ✅ | ✅ |
| Suspend / unsuspend (also signs them out) | ✅ normal users | ✅ anyone but themselves |
| Sign out on all devices · per-user daily limit | ✅ normal users | ✅ |
| All checks across users · delete a check | ✅ | ✅ |
| Policies for everyone (apply to every user and the extension) | ✅ | ✅ |
| Audit log (every admin action, can't be edited) | ✅ | ✅ |
| Create accounts with name (user / admin / super admin) | – | ✅ |
| Edit email, reset password (signs them out everywhere) | – | ✅ |
| Change roles (make admin / super admin) | – | ✅ |
| Delete a user and all their data | – | ✅ |
| Service settings: new accounts on/off, save checks on/off, default daily limit, keep checks for N days, clean up unused guests | read only | ✅ |

Safety rules: nobody can suspend/delete/change their own account; admins can't touch other admins; there is always at least one super admin; only registered accounts (with an email) can be admins; the server checks the role on every request.

**Create the first super admin** (command line only, never from the web):
```powershell
.venv\Scripts\python.exe -m app.admin create-superadmin you@example.com
```
It asks for a password if the account doesn't exist yet, or promotes your existing account. Then sign in on the dashboard with that email. `python -m app.admin list-admins` shows who has admin rights.

Code: `app/admin/` (service, settings store, command line), `app/api/v1/routes/admin.py`, `frontend/src/pages/admin/`. New tables `audit_log`, `app_settings`; new columns `users.role`, `users.suspended`, `users.daily_limit`, `policies.is_global`.

## 5. Security — the walls

| Layer | What protects it |
|---|---|
| Who are you | Every request carries a bearer token; only its SHA-256 hash is stored. Passwords: scrypt with salt. |
| Your data vs mine | Every query filters by `user_id`; someone else's check or policy answers "not found". |
| Roles | Server checks the role on every admin route (403). Hiding buttons is only cosmetic. Admins can't see other admins' or the super admin's checks. |
| Guessing passwords | 5 wrong tries per email (20 per network) → 15 minute wait. Unknown emails take the same time to answer. |
| Abuse | New guests 30/hour per network, accounts 10/hour, daily check limit per user. |
| Old sessions | Signed-in devices unused 30 days must sign in again; changing a password signs out other devices; suspend signs out everywhere. |
| Browser attacks | CORS allows only our dashboard in production; no cookies; nosniff / no framing / no referrer / no caching headers; HSTS in production. |
| Bad input | Size limits on every field; risky regex in policies refused; submitted values never logged. |
| Records | Every admin action in the audit log. |

**Google sign-in setup (once):** Google Cloud Console → APIs & Services → Credentials → Create OAuth client ID → Web application → add `http://localhost:5180` (and the live dashboard URL) under *Authorized JavaScript origins* → copy the client ID into `.env` as `GOOGLE_CLIENT_ID=…` → restart the backend. The "Continue with Google" button appears by itself.

## 6. Deploy (Neon + Render + Vercel, all free)

| Part | Where | Config in repo |
|---|---|---|
| Database | Neon (`shy-butterfly-31491230`, Singapore) | tables created by Alembic on first start |
| API | Render web service `veril-api` (Singapore) | `render.yaml` |
| Dashboard | Vercel, root directory `frontend` | `frontend/vercel.json` |

**1. Backend on Render.** render.com → sign in with GitHub → **New → Blueprint** → pick this repo → it reads `render.yaml`. Paste the secret values it asks for, from your local `.env`: `DATABASE_URL`, `LLM_API_KEY`, `LLM_BACKUP_API_KEY`, `GOOGLE_FACT_API_KEY`, `GOOGLE_CLIENT_ID`. Leave `CORS_ORIGINS` as `https://placeholder.invalid` for now. Deploy, then open `https://<service>.onrender.com/health` → `"backend":"running"`. Free services sleep after 15 minutes idle; the first request then takes ~50 s.

**2. Dashboard on Vercel.** vercel.com → sign in with GitHub → **Add New → Project** → this repo → **Root Directory: `frontend`** → Environment Variable `VITE_API_BASE_URL` = your Render URL (no trailing slash) → Deploy.

**3. Connect them.** In Render → veril-api → Environment, set `CORS_ORIGINS` to the Vercel URL (e.g. `https://veril.vercel.app`) → save (redeploys). In Google Cloud → OAuth client: add the Vercel URL to **Authorized JavaScript origins**.

**4. Extension.** Put both live URLs in `chrome-extension/config.js` and reload the extension.

**5. Check.** `tests\live\smoke.py --base https://<service>.onrender.com` → 39/39.

## 7. Feature list — old project vs new version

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

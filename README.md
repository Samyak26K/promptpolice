# VeriL — checks AI chat answers before you trust them

VeriL reads an answer from ChatGPT, Gemini, Claude or Perplexity, splits it into individual claims, looks each one up (Wikipedia and Google Fact Check) and tells you which claims are right, wrong or unclear, with a reliability score out of 100. It also warns you before you paste personal data (card numbers, emails, phone numbers…) into a chat.

B.E. final-year project by **Samyak Khobragade** and team.

## Use it now (nothing to install)

| | Link |
|---|---|
| **Dashboard** (check answers, history, insights, policies) | **https://veril-26.vercel.app** |
| API health | https://veril.onrender.com/health |

Open the dashboard, click **Use an example** → **Check answer**. No account needed; sign in (email or Google) to keep your history across devices.

> The API runs on a free server that sleeps after 15 minutes without visitors. The first visit after that takes about a minute ("Starting up…" in the sidebar), then everything is fast.

**The browser extension** isn't on the Chrome Web Store yet. To try it, load it from this repository (2 minutes, see [Install the extension](#4-install-the-extension-chrome-brave-edge)); it already talks to the live server.

## What's in the box

| Part | Folder | Built with | Live at |
|---|---|---|---|
| **API** (checking pipeline, accounts, admin) | `app/` | Python 3.12, FastAPI, SQLAlchemy, Alembic | Render |
| **Dashboard** | `frontend/` | React 18, Vite, React Router | Vercel |
| **Browser extension** (score under each answer, side panel, typing guard) | `chrome-extension/` | Manifest V3, plain JavaScript | load unpacked |
| **Database** | — | PostgreSQL on Neon (SQLite file locally) | Neon |
| AI model | — | Gemini (main), Groq (backup) | — |

How a check works:

```
answer ──► 1. split into claims (LLM) ──► 2. find evidence per claim ──► 3. verify each claim (LLM) ──► 4. score
                                            Wikipedia + Google Fact Check     supported / wrong / unclear       0–100, low / medium / high risk
           + personal-data scan, harmful-language check, jailbreak check, your own policies
```

**Accuracy** on 101 labelled test cases (`eval/`): risk level right **100%**, wrong-answer detection precision / recall / F1 **1.00 / 1.00 / 1.00**, average 7.9 s per check.

## Run it on your own computer

### 1. What you need

- **Python 3.11+** (3.12 recommended) — https://www.python.org/downloads/ (tick "Add to PATH")
- **Node.js 18+** (20 or newer recommended) — https://nodejs.org
- **Git** and **VS Code** (or any editor)
- A Chromium browser (Chrome, Brave or Edge) for the extension
- A free **Gemini API key** — https://aistudio.google.com/apikey (the checker needs an AI model)

### 2. Get the code and install

```powershell
git clone https://github.com/Samyak26K/promptpolice.git
cd promptpolice

# backend
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
copy .env.example .env

# dashboard
npm --prefix frontend install
```

On macOS / Linux use `python3 -m venv .venv`, `.venv/bin/python` instead of `.venv\Scripts\python.exe`, and `cp` instead of `copy`.

Now open `.env` and fill in at least the first line (**never commit `.env`**, it holds your keys):

| Setting | What to put | Needed? |
|---|---|---|
| `LLM_API_KEY` | your Gemini key | **yes** |
| `LLM_BACKUP_API_KEY` | a Groq key (https://console.groq.com/keys), used when Gemini is busy | optional |
| `GOOGLE_FACT_API_KEY` | Google Fact Check Tools API key, an extra evidence source | optional |
| `GOOGLE_CLIENT_ID` | OAuth Web client ID, shows "Continue with Google" | optional |
| `DATABASE_URL` | leave **empty** → uses a local file `veril.db`. Or a Postgres / Neon URL | optional |

Wikipedia needs no key.

### 3. Start it (two terminals)

**Terminal 1 — API**
```powershell
.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload --reload-dir app
```
Check: http://127.0.0.1:8001/health should show `"backend":"running"` and `"llm":"working"`. The database tables are created automatically on first start.

**Terminal 2 — Dashboard**
```powershell
npm --prefix frontend run dev -- --port 5180
```
Open **http://localhost:5180**. The dashboard talks to `http://127.0.0.1:8001` by default (change with `VITE_API_BASE_URL`).

**Make yourself an admin** (optional, unlocks the Admin panel):
```powershell
.venv\Scripts\python.exe -m app.admin create-superadmin you@example.com
```

### 4. Install the extension (Chrome, Brave, Edge)

1. Open `chrome://extensions` (or `brave://extensions`, `edge://extensions`).
2. Turn on **Developer mode**.
3. **Load unpacked** → choose the `chrome-extension` folder.
4. Pin VeriL (puzzle icon → pin) and **refresh any open chat tabs**.

By default the extension uses the **live** server. To use your local one, edit `chrome-extension/config.js`:
```js
export const API_BASE_URL = "http://127.0.0.1:8001";
export const DASHBOARD_URL = "http://localhost:5180";
```
then press ↻ on VeriL's card in the extensions page. (Change it back before committing.)

What you'll see: a score pill under each AI answer ("49 · 1 wrong claim"), a side panel with every claim and its source, a red "Sending paused" bar when you type personal data, and a "Clearer prompt" helper above the chat box.

**Signing in is shared:** signing in or out on the dashboard also signs the extension in this browser in or out, and the other way round. Settings → **Sign out everywhere** signs you out of every browser and device.

### 5. Tests

```powershell
.venv\Scripts\python.exe -m pytest -q                 # 80 unit/contract tests, ~10 s, no internet needed
.venv\Scripts\python.exe eval\run_eval.py --delay 2   # accuracy on 101 labelled cases (uses your AI key, ~15 min)
```
Whole-system test against a running server (makes and deletes its own test accounts):
```powershell
$env:VERIL_SUPER_EMAIL="you@example.com"; $env:VERIL_SUPER_PASSWORD="your password"
.venv\Scripts\python.exe tests\live\smoke.py                                   # local
.venv\Scripts\python.exe tests\live\smoke.py --base https://veril.onrender.com # live
```
GitHub Actions runs the tests, the migration check and the dashboard build on every push to `main`.

## Project layout

```
app/                    FastAPI backend
  api/v1/routes/        HTTP endpoints: evaluate, traces, stats, policies, auth, admin
  services/verification analyzer (claims) → evidence (Wikipedia, Fact Check) → verifier → scoring
  services/detectors/   personal data, jailbreak, policy engine
  auth/                 guest + email + Google accounts, tokens, rate limits
  admin/                admin panel logic, app settings, `python -m app.admin` CLI
  db/                   SQLAlchemy models, repository, database setup
migrations/             Alembic migrations (run automatically at startup)
frontend/               React dashboard (pages/, components/, lib/, api/client.js)
chrome-extension/       content/ (page reading, pill, guard, dashboard sign-in bridge), side panel, popup, background
eval/                   labelled cases, evaluation runner, results
tests/                  unit, contract and failure tests; live/smoke.py
render.yaml             Render deploy config      frontend/vercel.json  Vercel deploy config
```

## More documentation

- **[GUIDE.md](GUIDE.md)** — the full guide for teammates: setup, extension, database, admin panel, security, deployment, features.
- **[DATABASE.md](DATABASE.md)** — the tables, guest vs signed-in data, and how a check is stored.
- **[PROJECT_STRUCTURE.txt](PROJECT_STRUCTURE.txt)** — every folder and main file, one line each.
- **[CLAUDE.md](CLAUDE.md)** — change log, newest first: what changed, why and how.
- [project_context.md](project_context.md) — what the project is and its goals · [roadmap.md](roadmap.md) — phases
- [design.md](design.md) and [design_system.md](design_system.md) — design decisions, colours, components

## Troubleshooting

| Problem | Fix |
|---|---|
| `/health` says `"llm":"not configured"` | `LLM_API_KEY` missing in `.env`; restart the API after editing `.env`. |
| Dashboard says "Service offline" locally | The API isn't running on port 8001 (Terminal 1). |
| "Continue with Google" missing | `GOOGLE_CLIENT_ID` not set, or the API was started before you added it. |
| Google button blank / popup doesn't open | Add your site (`http://localhost`, `http://localhost:5180`, the live URL) to **Authorized JavaScript origins** in Google Cloud; in Brave allow Google logins (`brave://settings/socialBlocking`) and pop-ups. |
| Extension changes don't show | Press ↻ on VeriL in the extensions page, then refresh the chat tab. |
| Code change in `app/` not picked up | Stop the API (Ctrl+C) and start it again (`--reload` misses changes on Windows sometimes). |

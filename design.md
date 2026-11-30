# Design Log

Running log of UI/UX decisions for the VeriL dashboard and browser extension. Newest entries at the top of §3.
Tokens and components live in `design_system.md`.

## 1. Screenshot index

| Version | Folder | Contents |
|---|---|---|
| v2 — Phase 4 dashboard (2026-11-30) | `design/screenshots/v2-phase4/` | Every page in light, dark and mobile: `01-check-empty`, `02a-check-progress`, `02-check-result`, `03-history`, `04-trace-detail`, `05-insights`, `06-policies`, `07-settings` (`-light`, `-dark`, `-mobile`). Capture: `design/tools/shoot_dashboard.mjs`. |
| v1 — hackathon baseline (2026-11-30) | `design/screenshots/v1-hackathon/` | `dashboard-01-empty`, `dashboard-02-empty-fullpage`, `dashboard-03-result`, `dashboard-04-result-fullpage`, `extension-01-overlay-initial`, `extension-02-overlay-analyzed`, `extension-03-realtime-policy-typing`, `extension-04-popup` |

Re-capture: `design/tools/shoot.mjs` (Playwright + Microsoft Edge, loads the unpacked extension, uses `design/tools/mock-chat.html` as a fake chat page). Branded Chrome no longer allows `--load-extension`; Edge does.

```powershell
# one-time, in any scratch folder: npm i playwright-core@1.49.1
$env:CHROMIUM = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
node design/tools/shoot.mjs "<repo>/chrome-extension" "<repo>/design/screenshots/<version>" "http://localhost:5180" "http://127.0.0.1:5190/mock-chat.html"
```

## 2. Critique of v1 (baseline)

### Dashboard
- **Generic "AI dark template" look**: navy + cyan glow, glass cards, radial gradients, everything in rounded-3xl boxes. Reads as templated, not as a trust/verification tool.
- **No hierarchy of answer**: the user's real question — *"can I trust this response, and which part is wrong?"* — is buried. Confidence 50%, Relevance 83%, Fact score 79%, "Unverified", "Medium" all compete with equal weight and partly contradict each other.
- **Claims are the product but look like footnotes**: verdicts are small grey pills; evidence is a wall of underlined link text including raw `[google_fact_check]` tags.
- Left column is mostly empty space after analysis (input panel stretches to page height).
- Audit log and policies are pushed to the bottom of the results column; no navigation between areas.
- Jailbreak card is green-tinted and visually louder than the actual problems.
- Static source badges (Wikipedia, News, Web, AI) imply checks that didn't happen.

### Extension overlay
- Fixed 330px dark panel covering the chat; on a light ChatGPT/Claude page it's jarring.
- Header controls wrap into two rows (Policy, Dashboard, Analyze, +, ×) — cramped, unclear.
- Two floating cyan buttons ("Optimize", "Analyze") stacked above the panel, plus the panel's own Analyze → duplicate actions.
- "Unverified · 71%" + four source chips stacked vertically waste the panel height; flags appear below the fold.
- Realtime policy guard is OFF by default and gives no inline feedback while typing a card number (see `extension-03`).

### Popup
- Shows "Waiting / —" and empty textareas until a chat is analysed; it repeats the overlay rather than complementing it.
- No settings (API URL, policy mode, account), no link to the dashboard.

## 3. Decisions log

### 2026-11-30 — Phase 4: dashboard rebuilt ("proofreader's desk")
- **Rejected the v0 proposal** (warm paper + Instrument Serif + Geist): cream background with a high-contrast serif is now the most common AI-generated look, which is exactly what we wanted to avoid. Kept its good ideas (verdict first, evidence as hero, colour = verdict).
- **Concept:** VeriL proofreads AI answers, so the result screen is a marked-up manuscript. Supported sentences get a green underline, unverified a dotted amber underline, contradicted a red strike-through. Numbered margin notes carry verdict, basis, quote and sources. This is the one bold element; the rest of the UI is quiet.
- **Palette:** cool mineral grey ground + blue-black ink (instead of cream), verdict colours only for verdicts, one cobalt for actions. Real dark theme.
- **Type:** Schibsted Grotesk (interface) + Newsreader (the answer, quotes, wordmark).
- **Information order:** score + plain headline + risk reasons → manuscript + notes → six signals (faithfulness, citation coverage, answers the question, harmful language, personal data, policies) → which model checked it, time, sources, link to history.
- **New pages:** History (filter by risk, contradicted-only, source, search; tally of claim verdicts per row), Trace detail (same result view + delete), Insights (KPI strip, checks per day SVG chart, risk bar, by-model table, recent contradicted claims), Policies (server-side CRUD), Settings (API address saved per browser + live API/model status).
- **Removed:** glass cards, radial gradients, neon cyan, the static "Wikipedia / News / Web / AI" badges, the jailbreak keyword panel, all-caps labels.
- **Copy:** plain language ("Check an answer", "Personal data", "Answers the question"); errors explain the fix ("Can't reach the VeriL API at … change the address in Settings").
- **Fixes found while reviewing screenshots:** global tabular figures added a gap before every full stop; wordmark picked up the active-nav style; question shown twice; signals wrapped 5+1; score stranded beside the headline on mobile; "claim(s)" plurals.
- **Open:** checks-per-day chart has little to show until there are several days of data; extension (Phase 5) still uses the old look.

### 2026-11-30 — Baseline captured, direction proposed (pending team review)
- Direction: **"evidence ledger"** — calm, editorial, light-first UI that foregrounds *claims and their evidence*. Details in `design_system.md`.
- Information order for a result: **Verdict sentence → claim list (with inline verdict + evidence) → supporting signals (toxicity, PII, policy) → trace metadata**.
- Extension: move from injected overlay to a **compact pill + Chrome side panel**; popup becomes status + settings.
- Status: proposal only, nothing implemented yet.

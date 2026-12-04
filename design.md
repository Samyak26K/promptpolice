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

### 2026-12-01 — Accounts, Settings clean-up, extension screens, motion
Canvas: https://claude.ai/artifact/DLxkBcNK34G5yDi4T4ydAN (pages "Notebook final" and "Extension").
- **No API address in the UI.** The backend URL is built into the dashboard and extension at deploy time; Settings now has Appearance, **Account** (guest → Sign in), **Privacy** (save-history switch, delete all my data) and Service status.
- **Accounts:** every browser/extension gets a private **guest account** automatically (no login screen). **Sign in** (email + password; "Continue with Google" shown disabled until an OAuth client exists) only to sync across devices and between extension and dashboard; guest checks move into the account. Entry points: sidebar footer ("Guest, Sign in to sync"), Settings > Account, the Sign-in page, and the extension panel footer.
- **Extension:** small pill under each AI answer ("49, VeriL: 2 wrong claims") opens Chrome's **side panel** (400 px) instead of an overlay covering the chat. Panel states: Checking (real pipeline steps + skeleton), Result (gauge, wrong claims first with evidence quote, safety chips, **View in dashboard**, check again), Typing guard (personal data found, which policy applies, **Mask it** / Send anyway), Sign in. Toolbar popup: site support, today's counts, three switches (auto-check, typing guard, score pill), Open side panel, Dashboard.
- **Motion spec** (sticky note on the canvas): gauge/bars fill 600 ms ease-out on first show; claims/sections fade + 8 px rise, 40 ms stagger, once; claim expand 180 ms with chevron rotation; button press 0.98; skeleton shimmer while checking; toasts slide up 200 ms; theme cross-fade 150 ms. Only `transform`/`opacity`; all off under `prefers-reduced-motion`.

### 2026-11-30 — Chosen: "Notebook final" (A + B's gauge), dark by default
Team picked **Direction A (Notebook)** with these changes, designed on the "Notebook final" page of the canvas (https://claude.ai/artifact/DLxkBcNK34G5yDi4T4ydAN#page-final):
- **Result:** Spaces' half-circle **score gauge** added to an outlined Overview box (gauge + risk pill + red summary callout + Checked by / Evidence / Sent from). Then outlined boxes: Scores (4 tiles + safety chips), The answer (highlighted sentences + legend), Claims (expandable, quote with coloured left rule).
- **Insights:** Notebook layout with **every section outlined**. Order: Summary (4 KPIs) → Checks per day + Risk levels → **Recently caught** (moved up) → **By model** (moved to the bottom).
- **All screens designed:** Check an answer, Result, History, Insights, Policies, Settings, each in **dark (default)** and **light**, plus phone-width (390 px) Result and Insights.
- **Theme:** app opens in **dark**; sun/moon button in the sidebar and an Appearance section in Settings (Dark (default) / Light / Match my device).
- **Responsive:** grids use auto-fit; below 760 px the sidebar becomes a top bar (recent checks and status hidden), padding tightens, tables scroll inside their box.
- **Font:** Onest throughout.

**Tokens (dark / light):** page `#17181A` / `#FFFFFF` · sidebar `#1F2023` / `#F7F7F5` · section `#1C1D20` / `#FFFFFF` · outline `#2E3034` / `#E7E7E4` · ink `#E8E9EA` / `#2B2F33` · secondary `#C9CCD0` / `#4A4F55` · muted `#9A9EA4` / `#6F747A` · tile `#24262A` / `#F6F6F4` · action `#5B9BF0` / `#2563C9` · wrong `#F0776B` on `#3B2220` / `#B23A31` on `#FBE9E7` · correct `#5CC28D` on `#1B3326` / `#2F6E4B` on `#E7F2EB` · unverified `#E5B454` on `#3A2F16` / `#8A5A0B` on `#FBF0D8`.

Next: rebuild `frontend/` to match (replaces the Phase 4 "proofreader's desk" styling); update `design_system.md` when it ships.

### 2026-11-30 — Three new directions for review (Notion / Arc inspired)
Feedback on the Phase 4 "proofreader's desk" dashboard: make it friendlier (Notion / Arc feel), make the scores and key info clearer, better fonts, and review options before building. Designed on a Claude Design canvas: **https://claude.ai/artifact/DLxkBcNK34G5yDi4T4ydAN** (private until shared from its Share menu). Each direction has a result screen and an Insights screen, all using the same real Tesla/moons check and the real stats from our 87 stored checks (the checks-per-day chart is marked illustrative).

| Direction | Feel | Score treatment | Claims | Fonts |
|---|---|---|---|---|
| **A. Notebook** (Notion-like) | White document page, soft sidebar with recent checks | Properties table (Risk, Reliability 49/100 with bar) + red summary callout + 4 score tiles | Expandable claim blocks with quote boxes | Onest |
| **B. Spaces** (Arc-like) | Periwinkle sidebar, content on a floating rounded panel | Half-circle gauge + 4 pastel tiles (wrong / correct / sources / safety) | Answer and claims side by side, filter chips (Wrong / Unverified / Correct) | Bricolage Grotesque + Figtree |
| **C. Report card** | Top tabs, white rounded panels on light grey | Big score ring + "What we found" in plain words + "Why 49?" explanation | "Fix these first": what the answer said next to what the evidence says | Lexend |

Plain-language labels in all three: "Wrong claims" (hallucination rate), "Correct claims" (faithfulness), "Claims with a source" (citation coverage). Status: waiting for the team to pick one (or mix parts) before rebuilding the dashboard.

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

## 2026-12-01 — Extension redesign: feature parity with the old extension

Reviewed every feature of the old `chrome-extension/` (contentScript 3,000 lines, popup, background) and gave each one a home in the new design. Canvas page "Extension", second row.

| Old feature | New design |
|---|---|
| Reads ChatGPT / Claude / Gemini / Perplexity / generic chats; waits for streaming to settle; auto-check | Same scraping; side panel **Checking** state; "Auto-check on" in the pager bar |
| Floating Analyze button, popup Analyze | **Check again** (panel footer), **Check now** (popup), **Check this page anyway** (empty state) |
| Draggable overlay over the page | Chrome **side panel** + **score pill** under each answer |
| Risk / confidence / relevance / fact-check + source badges | Gauge + verdict, claims with quotes and source, **Other checks** list, sources line |
| Hallucination / toxicity / PII / jailbreak flags | **Other checks**: answers the question %, harmful language, personal data, jailbreak attempt, your policies |
| Prev / Next through earlier answers on the page | **Answer 5 of 5** pager |
| Extracted prompt / response with char counts | **What VeriL read** (expandable) |
| Local audit log (50 items) | **Recent checks** (server-side, per user), link to dashboard |
| Open dashboard with payload in URL | **View in dashboard** (one-time link code) |
| Realtime policy mode, "Add Mask", Enter/Send blocked | **Typing guard**: red strip on the message box, matches highlighted, **Mask all**, panel details with block / warn / flag per item, masked preview |
| Default rules (email, +91 phone, cards, Aadhaar, PAN, password/API key/token/secret; medical = warn) | Built-in guard rules in panel **Settings**; dashboard policies sync in |
| Prompt optimizer (LLM rewrite, local fallback, copy to input) | **Prompt helper** chip + card: Use this / Copy / Suggest another |
| Toolbar badge by risk, "!" on error | Kept: score on the badge in its risk colour |
| Errors, timeout, backend offline | **Problems** state: unreachable + retry, daily limit, limited-help (degraded) |

Panel states (`X-Panel` prop `state`): checking, result, read, guard, history, settings, empty, error, signin. Popup gains latest-answer row with **Check now** and a Prompt helper toggle. Guard runs entirely in the browser; nothing is sent while typing.


## 2026-12-01 — Dashboard redesign: feature parity with the old hackathon dashboard

Reviewed the old `App.jsx` (commit a249efb, ~1,000 lines). Where the Notebook design already does a feature better it stays; what was missing is now designed.

| Old feature | Notebook design | Status |
|---|---|---|
| Prompt + response input, Analyze, Load sample | Check page: Check answer, Use an example | improved |
| Risk level + colour legend | Gauge, risk badge; bands explained in **Why this score** | improved |
| Confidence score | Reliability score | improved |
| Fact score / status, claims with verdict + explanation | Claims (evidence quote, source, % sure) + Scores | improved |
| Relevance score % + "low alignment" note | **Safety and policies → Answers the question** | added |
| Hallucination / toxicity / PII flags | Claims + Safety and policies rows | added |
| Jailbreak detection (pattern heuristic) | **Safety and policies → Jailbreak attempt** | added (backend must add the check) |
| "Why this was flagged" explainability | **Why this score** (reliability.reasons) | added |
| Policy compliance per policy | **Your policies** table: matched, action, reason | added |
| Related references with links | **Sources used** (title, URL, which claim) | added |
| Audit log (local) + Clear logs | History (server, per user) + **search** + **Clear history** | added |
| Custom policies: name, category, regex/text rules, block/warn/flag, delete | Policies page (+ on/off) | improved |
| Extension handoff via URL payload | View in dashboard with one-time link code | improved |

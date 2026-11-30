# Design Log

Running log of UI/UX decisions for the VeriL dashboard and browser extension. Newest entries at the top of §3.
Tokens and components live in `design_system.md`.

## 1. Screenshot index

| Version | Folder | Contents |
|---|---|---|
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

### 2026-11-30 — Baseline captured, direction proposed (pending team review)
- Direction: **"evidence ledger"** — calm, editorial, light-first UI that foregrounds *claims and their evidence*. Details in `design_system.md`.
- Information order for a result: **Verdict sentence → claim list (with inline verdict + evidence) → supporting signals (toxicity, PII, policy) → trace metadata**.
- Extension: move from injected overlay to a **compact pill + Chrome side panel**; popup becomes status + settings.
- Status: proposal only, nothing implemented yet.

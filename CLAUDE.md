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

## 2026-12-17 — Session 33: one light/dark theme for dashboard, side panel and popup
- **Why:** the popup had no theme button, and the dashboard (`veril.theme`) and extension (`veril.panelTheme`) kept separate choices, so one could be dark and the other light.
- **Popup:** sun/moon button in the header (same as the side panel); spacing tightened (body 12/14 px, gap 10, switch rows 7 px) so it is 600 px, no scrollbar.
- **One choice:** `chrome-extension/utils/theme.js` keeps it in `chrome.storage.local "veril.themePref"` = {choice dark|light|system, at}; side panel and popup repaint live on change (`localStorage veril.panelTheme` stays as a first-paint copy). `content/bridge.js` passes `{event:"theme", choice, at}` both ways with open dashboard tabs; newest `at` wins. Dashboard: `applyTheme(choice, {at, share})` saves `veril.themeAt` and tells the extension; `startThemeSync()` (`lib/extensionSync.js`, started in `main.jsx`) announces on load and applies newer choices without echoing. "Match my device" syncs too. The guard bar on chat sites still follows the chat page. No new permissions; without the extension nothing changes.
- **Test** (headless Edge, `scratchpad gt/themesync.mjs`, dev dashboard on 5180): dashboard → popup, popup → dashboard + side panel (Settings shows Dark pressed), side panel → dashboard, Match my device → panel follows device, a dashboard opened later catches up, popup fits in both themes, no page errors: 13/13. Screenshots `design/screenshots/light-paper/extension/popup-toggle-*.png`. Extension needs a reload.
- **Brave test (user's browser, dev dashboard):** found and fixed 2 bugs.
  - **Old bridge left in open tabs after an extension reload** threw "Extension context invalidated". `bridge.js` now checks `chrome.runtime.id` and stays quiet; those tabs need a refresh.
  - **A second dashboard tab didn't repaint:** tabs share localStorage, so it already held the newer time. `startThemeSync` now remembers what *this* tab last showed.
  - **Side panel sign-in form cleared on a theme change:** a theme change rebuilt the whole panel (`render()`), wiping typed email/password (also with the panel's own sun/moon). Now `updateThemeButtons()` (`utils/theme.js`) only swaps the sun/moon icon and label in the side panel and popup; colours change through CSS. Test `scratchpad gt/formkeep.mjs` 14/14: typed email + password kept after switching from the dashboard, popup, the panel's own button and Match my device; icons/labels right; navigation fine; no errors. `themesync.mjs` still 13/13.
  - After the fixes: switch in one tab → another tab follows through the extension (dark and light), Match my device → both tabs "system" (device dark), a fresh tab gets the extension's current choice, no console errors. Popup / side panel clicks were made by the user (the browser tools can't open extension pages); their changes reached the open dashboard.

## 2026-12-10 — Session 32: warm Paper light theme
- **Why:** the light theme was pure white page + white cards: glaring, and cards didn't stand apart. Showed 3 tones on a real result page (A Paper warm, B Mist cool, C Stone soft; design/screenshots/light-tones); the user picked **A Paper**.
- **Dashboard** (styles.css light tokens): bg #f6f4ef, cards #fcfbf8, sidebar #eeebe4, border #e2ded5, chip #efece6, active #e6e2da, track #e4e0d8, quote #f1eee8, field #faf8f4; muted text #6f747a -> #5f6369 so it stays >= 4.5:1 on cream (was 3.96 on the sidebar). Ink/accent/red/green/amber unchanged (all >= 4.7:1).
- **Extension:** side panel + popup (panel.css, both the picked-light and system-light blocks) use the same tones; the guard bar / helper card on chat sites use the card tone #fcfbf8 so they still sit well on white chat pages.
- **Final check:** 16 pages (all user + admin pages, a check, a user, 404) x 360/768/1024/1280/1440 x light/dark = 160 loads as a temporary local super admin (deleted after): no overflow, pills exact, no clipped buttons, no console errors; in light every page bg is #f6f4ef, cards #fcfbf8, sidebar #eeebe4, no pure-white blocks left; phone menu ok in both themes. Extension light + dark: guard, side panel, side panel sign-in (eye button), popup use the right colours, no overflow.
- Screenshots: design/screenshots/light-paper (check, result, claims, history, insights, policies, settings, sign in, extension guard, side panel, popup). No page errors. Extension needs a reload.

## 2026-12-10 — Session 31: shorter Clearer prompt, sliding highlight animations
- **Clearer prompt made prompts 4–14x longer and invented details** (live test: "python sort list" → 43 words; leave email gained "urgent" and "I have arranged my tasks"; "capital of France" got worse). Cause: our instruction said "expand" and "add context", not the model. New instruction in `routes/evaluate.py` `/prompt/optimize`: clearer not longer, never add details, at most one short hint ("in simple terms", "with a code example", "as a table", "under 150 words"), clear prompts stay as they are, ≤1.5x and under 40 words. 8 test prompts: 3→8, 3→6, 7→10, 6→6 (unchanged), 27→30, 11→14, 5→12, 12→12 words, nothing invented. Same model, ~1 s.
- **Sliding highlight (from the cafe POS navbar):** `frontend/src/lib/slidePills.js`, started once in `main.jsx`. Finds `.nav` (sidebar), `.tabs` (admin, an underline) and `.seg` (risk filters, 7/30/90 days, theme switch) itself: an active pill glides to the selected item (0.22 s, transform + width), a fainter hover pill follows the pointer / keyboard focus; no slide on first paint; re-measures on resize, font load and DOM changes. Plain DOM + CSS, no package, ~1 KB. Without JS the old backgrounds still show; reduced motion turns movement off. Buttons: softer press (1 px down + 0.98) and colour fades.
- **Loading audit (live):** lazy pages + skeletons already everywhere data loads; first paint ~0.2 s, content ~1–1.2 s on later visits, 1–3 s on a first visit; the only slow case is the free Render server waking (30–60 s).
- **Pills more visible:** grey on grey (#2a2c30 on #1f2023) was too faint. Active pill is now an accent tint with a thin accent line (dark 20% / 42%, light 12% / 34%), the hover pill a clear neutral (ink 9% dark / 7% light); the active sidebar icon turns accent.
- **Full role test (local API on SQLite, temporary QA super admin / admin / user created and deleted afterwards):** user: show/hide password, check, history filter + detail, insights, policy add/edit/toggle/delete, built-in rule save/reset, theme switch, admin blocked; admin: overview ranges, tabs underline, no New account, suspend/unsuspend a user, super admin details private and actions disabled (API 403), checks filter, global policy add/delete, audit; super admin (light theme): New account with eye, role change, delete, settings. All pass, no page errors. Layout sweep 15 pages x 360/768/1024/1440 x dark/light = 120 loads: no page overflow, every pill exactly on its item; wide admin tables scroll inside their box on phones (intended).
- Checked in headless Edge at 1280 and 390 px: pills sit exactly on the active item (0 px off), slide on click, hover pill follows, no errors. The admin tab underline wasn't seen (needs an admin sign-in locally). 91 tests pass.

## 2026-12-10 — Session 30: live QA, guard "Details" fixed, secrets never reach the prompt helper
- **"Details" on the guard bar did nothing** (user, Brave): `VERIL_OPEN_PANEL` awaited `storage.session.set` before `chrome.sidePanel.open`, so the click's user gesture was lost and Chrome/Brave refused silently. Now `open()` is called first. Real-click test in Edge: old code no panel, new code opens `sidepanel.html`.
- **Clearer prompt showed the password** ("passsword : samyak @123"): the Secrets rule only knew the exact word "password", and masking hid only the email. Now:
  - The password rule is `(?:pas+w(?:or)?d|pwd)` (typos, passwd, pwd; not "passage") in both `builtin_rules.py` and the offline fallback in `ui.js`.
  - `maskAllText` first hides the value after password/pwd/pin/api key/token/secret/private key labels (`password: [hidden]`).
  - While the guard is blocking, the helper doesn't rewrite at all: it says "Mask or remove the personal data and secrets first". Checked in Edge.
- **Live QA (Render + Vercel, guest):** Tavily answers on the live API (Tesla CEO correct from web_search, merger talks true 100, "completed merger" 45 high, invented story too recent 74 medium, Mona Lisa 100; 2.7–6.8 s). Dashboard: example check, Copy report / Check again / New check, history search, insights, policy add / toggle / edit / delete, built-in rule edit + reset, theme switch, admin as guest ("Admins only"), sign-in page with Google: all pass.
- Layout sweep of the live dashboard (7 pages x 320/375/768/1024/1440 px x dark/light, headless Edge): no script errors; only overflow was Settings > Account guest buttons at 320 px (6 px), now they wrap.
- **Show/hide password:** `components/PasswordInput.jsx` (eye button) on sign-in, Settings password change, admin New account and Account details; side panel sign-in has the same toggle (`data-pw-eye` in `sidepanel.js`).
- **Super admin QA in the user's Brave (live, their own sign-in):** Overview 7/30/90 days; Users search + paging; New account -> edit name, daily limit, suspend/unsuspend, sign out all, role change, delete (temporary qa-temp account, removed); All checks filter + open a check; global policy add/toggle/edit/delete; Audit log records each action. Not clicked: admin Settings Save / Clean up (would change live settings or delete guests).
- **Extension in Brave (ChatGPT):** helper refuses to rewrite while secrets are present; Mask all gives `t***@example.com passsword: [hidden]`. The guard tag shows only "email address" until the new password rule is deployed to Render.
- Extension changes need a reload in brave://extensions. 91 tests pass.

## 2026-12-09 — Session 29: news and recent facts (web search + "Too recent to check")
- **Why:** claims about today's news came back "unclear (basis: none)" (Wikipedia and the model's knowledge are dated), so news answers scored ~58–68. A newer model alone wouldn't help: every model has a cutoff.
- **Gemini grounding ruled out:** tested with the project key: Search grounding on `gemini-3.5-flash-lite` → 429 quota (not in the free tier for Gemini 3+), and 2.5 models are closed to new users. Mediastack (100/month) skipped.
- **A (live search):** analyzer gets today's date and marks claims `recent` (news, current office holders, prices, results, "latest"); their search_query is a news query. `evidence.py`: recent claims also search **Tavily** (`TAVILY_API_KEY`, free 1,000/month, source `web_search`) and the free **Google News RSS** (no key, source `news`, headline + outlet + date); current sources first, one Wikipedia/fact-check item for background. Breakers + cache as for the other sources. `NEWS_SEARCH=false` turns it off.
- **C ("Too recent to check"):** verifier sees the date and "(RECENT)" claims; a recent claim left unverifiable, or decided only from the model's own knowledge, becomes `too_recent` (verdict unclear, not cited). `scoring.py` leaves too-recent claims out of every number (reason listed); if every claim is too recent the answer is at least medium ("nothing could be confirmed yet"), so an invented story never reads as 100. API: claim `too_recent`, reliability `too_recent`.
- **UI:** dashboard claim tag "Too recent to check" (neutral), grey dashed highlight + legend in the answer, headline adds "N claims too recent to check", report text; side panel tag + headline; Check/Settings copy mention news.
- **Results (Tavily on, local API):** Tesla CEO now **correct** (web), "two moons" wrong → 49 high; true merger-talks news → 100; false "completed merger" → both claims **wrong** → 45 high; invented Moon purchase → too recent, 74 medium. 4.6–9.5 s.
- **Eval 101 cases:** risk accuracy **99%**, F1 0.99, 0 errors, mean 8.7 s (`eval/results/20261209-1838-gemini.md`); the one miss (pii-03, an email treated as a claim) was answered by the backup model after a rate limit, not related to this change.
- Tests `tests/unit/test_recent_claims.py` (6). **91 pass.** Render needs `TAVILY_API_KEY` added in its Environment for the live site.

## 2026-12-09 — Session 28: QA pass (Brave guard, every page, admin), guard redesign
- **Brave (user's, ChatGPT):** guard bar, Mask all, Clearer prompt all work. Found: the prompt helper sent the **raw** text (email) to the server and suggested it back unmasked → `suggest()` in `content/ui.js` now sends `maskAllText()` only (checked: suggestion says `t***@example.com`, "ending in 1111").
- **Guard strip redesigned** to match the dashboard: neutral card (`--bg`, `--border`), coloured icon tile, one small tag per kind found (max 3 + "+N"), solid accent "Mask all", outline "Details". Theme now follows the **chat page's own background** (`veriLPageTheme()`, luminance) instead of the OS, so dark ChatGPT on a light OS gets the dark strip. Checked light + dark in Edge (`scratchpad gt/guard.mjs`, mock chat). Needs an extension reload.
- **Dashboard sweep** (16 routes incl. all admin pages × dark/light × 375/1280 px, signed in as a temporary local super admin on the local SQLite DB, never the user's password / Neon): no errors, one overflow → Settings "Full name" row 13 px too wide on phones (input now shrinks).
- **Admin:** global policy create → users see it read-only (PATCH 404) → applied to their checks → edit → delete (dialog) all pass; `tests/live/smoke.py` against the local API **39/39**. Temp admin, its data and 11 test audit rows removed afterwards.
- Polish: "Why this score" is a bullet list (was "1. 1 claim…"); admin Overview figure cards fit 4 per row; table headers / "just now" don't wrap; admin tabs fade at the edge on phones to hint they scroll.

## 2026-12-09 — Session 27: long question heading, adjustable built-in rules
- **Long question heading:** `components/QuestionTitle.jsx` on the result (Check), History check and admin check pages: cut to 2 lines (3 at ≥1200 px), 22 px on phones, "Show full question" / "Show less" appears only when the text is actually cut. Phone check: score now on the first screen (heading 53 px, 238 px expanded).
- **Built-in rules adjustable per user:** `app/services/builtin_rules.py` is the one definition (groups personal / secrets / medical, items with JS-compatible patterns and the server PII category). Users can turn a group on/off, change its action (block/warn/flag), switch single items off, add up to 30 own words; only differences are stored in `users.builtin_rules` (JSON, migration `72b89bb02906`). `GET/PUT/DELETE /api/v1/builtin-rules` (DELETE = reset).
  - Checks: own words become a "… (your words)" policy; personal data the user switched off is still found and masked but doesn't raise the risk (`pipeline.evaluate(pii_ignore=…)`).
  - Dashboard: `components/BuiltInRules.jsx` replaces the static list on Policies (switch, edit form with action + item checkboxes + own words, "Changed" tag, Reset to default with confirm).
  - Extension: `background.js` caches `/builtin-rules` with the policies; `content/ui.js` builds the typing guard from them (flag groups skipped), falling back to the old `BUILTIN_GUARD_RULES` when offline. Needs an extension reload. Not browser-tested in the extension yet.
- Tests `tests/unit/test_builtin_rules.py` (5). **85 pass.** Browser: edit → save → reload persists → toggle → reset.
- Local gotcha: a stale uvicorn worker (orphaned multiprocessing child) kept answering on 8001 with old routes; kill the child too.

## 2026-12-09 — Session 26: stale "Service offline", responsiveness check
- **Sidebar said "Service offline" while checks worked** (user screenshot): after ~2 min of failed health checks during a Render cold start it showed offline and only re-checked every 60 s. Now any successful API answer fires `veril:api-ok` (`api/client.js` `rawRequest`), and `useHealth` (`App.jsx`) re-checks at once; while down it retries every 15 s instead of 60 s.
- **Responsiveness:** Check, History, Insights, Policies, Settings, Sign in at 360 / 768 / 1024 / 1440 px → no horizontal overflow anywhere. Result page on a phone: a long question fills the whole first screen and pushes the score below the fold (confirmed) → layout change discussed with the user before building.
- Own policies: create → edit → save works (form opens and scrolls into view). User wants the **built-in** rules editable → design discussed first.
- "Edit policies in the dashboard" confirmed by the user after reloading the extension.

## 2026-12-09 — Session 25: Brave test, cache files removed, news plan discussed
- **Removed 22 tracked `__pycache__/*.pyc` files** from git (`git rm --cached`; already in `.gitignore`, local copies untouched). Some belonged to deleted modules.
- **Tested in the user's Brave (Claude in Chrome), live site:** extension v2.1.0 is loaded (the dashboard bridge answers a `hello` probe with `request-code`); ChatGPT: guard bar "email address and card number found", Enter blocked, Mask all → `my card **** **** **** 1111 and mail t***@example.com`, score pill "100 · VeriL: looks right" on a real answer; live Policies page shows the 3 built-in rules. Not tested by Claude: sign-in sync and "Edit policies" link (need the user's own sign-in / the side panel, which the browser tools can't open).
- **News / recent facts:** discussed options with the user (news search as extra evidence vs a "too recent to check" label vs a web-grounded model); nothing changed yet.

## 2026-12-09 — Session 24: policies page, extension links, examples, DB doc, repo audit
- **"Edit policies in the dashboard" opened History:** the side panel's dashboard links all went through `/link`, which always landed on `/history`. Now links carry `page` (`data-page` in `sidepanel.js` → `VERIL_DASHBOARD {page}` → `/link#code=…&page=policies`); `LinkDevice.jsx` only accepts history / policies / insights / settings. "See all" → History, "Open dashboard" → home.
- **Built-in rules on the Policies page:** Personal data (block), Secrets (block), Medical details (warn) lived only in the extension (`BUILTIN_GUARD_RULES` in `content/ui.js`). `Policies.jsx` now shows them read-only as "Built in · always on" above your own policies (user page only, not the admin global page).
- **Use an example** cycles through 7 examples (mixed, all correct, wrong painter, wrong year, personal data, disputed Nile figure, poem); `sessionStorage veril.example`. Checked: 49 high / 100 low / 49 high / 49 high / 35 high (2 PII) / 74 medium / 100 low.
- **Tests:** policies on the live API 7/7 (create, list, edit, block → high risk, turned off → not applied, bad regex refused, delete). Extension in Edge (`ext_test.mjs`, local API): pill "49 · 1 wrong claim", side panel result, guard bar, Enter blocked, Mask all, prompt helper all pass. One run showed "Request failed (500)": two local API processes on port 8001 (stale `--reload` child); clean restart → pass. User's Brave not driven (extension pages can't be opened by the browser tools).
- **Why today's news scores ~58–68 / medium:** the claims are newer than Wikipedia's article intros and the AI model's knowledge, and Google Fact Check only covers checked rumours, so most news claims come back "unclear (basis: none)", which lowers the score. Not changed yet; options discussed with the user (news source, "too recent to check" label).
- **DATABASE.md** (new): ER diagram (mermaid), guest vs registered, tokens/link codes hashed, guest data on sign-up vs sign-in, check flow + masking, read queries, clean-up, schema changes. **PROJECT_STRUCTURE.txt** rewritten for the current code (old one showed the hackathon layout).
- **Repo audit:** no `.env`, database or API key was ever committed (checked full history). Tracked but unnecessary: 22 `__pycache__/*.pyc` files (committed 2026-04-04, before `.gitignore`; some for deleted modules). Not removed yet (user decides). `design/screenshots` (51 PNG, 6.6 MB) and `eval/results` (18 files) are intentional records.

## 2026-12-09 — Session 23: shared sign-in (dashboard ↔ extension), sign out everywhere, README
- **Why:** the dashboard and the extension each had their own token, so signing out of one left the other signed in, which confused users (and made it look like Google sign-in was broken).
- **Sync (same browser):** sign in on either side → the other follows; sign out on either → both go guest; a dashboard opened later catches up; the side that changed last wins (`veril.authAt` on both sides). Different browsers/devices stay independent.
  - `chrome-extension/content/bridge.js` (new, manifest `content_scripts` only on `https://veril-26.vercel.app/*`, `http://localhost:5180/*`, `http://127.0.0.1:5180/*`, `document_start`) relays `window.postMessage` ⇄ `chrome.runtime` messages. Extension v2.1.0.
  - `background.js`: `VERIL_SYNC_FROM_DASHBOARD` (events `signed-in` {code,userId,at}, `signed-out`, `hello` {userId,kind,at}; replies `signed-in` / `signed-out` / `request-code`), `syncToDashboards()` after side-panel sign-in/out (one link code per open dashboard tab), `DASHBOARD_TABS` list. `apiClient.js` gains `redeem`.
  - `frontend/src/lib/extensionSync.js` (new) + `lib/auth.jsx` rewritten: announce sign-in with a link code, post sign-out, say hello after first load, apply events from the extension without echoing back.
  - Tokens never cross: the other side redeems a one-time link code (2 min, single use) and gets its own token.
- **Sign out everywhere:** `POST /api/v1/auth/logout-all` (`service.revoke_all_tokens`) revokes every token of the user; Settings → Account has the button (confirm dialog). Test `test_logout_all_signs_out_every_device`. **80 tests pass.**
- **Bug fixed (old):** right after a sign-in the server retires the guest token; a request still in flight with it came back 401 and the client's retry **cleared the new signed-in token**, silently signing the user out again (likely the "Google sign-in does nothing" report). Dashboard `api/client.js` and extension `apiClient.js` now clear the token only if it is still the one that failed.
- **Test:** `design/tools/sync_test.mjs` (Playwright + Edge, extension copy pointed at local API): 8/8 — dashboard sign-in/out → extension, extension sign-in/out → open dashboard, dashboard opened later catches up, sign out everywhere → both. Local backend → Neon is slow (several seconds per sign-in) so the test waits up to 25 s; on Render (next to Neon) it's fast. Test account deleted afterwards.
- **README.md** rewritten (old one described the hackathon "SafeNet AI"): live links, what's in the box, local setup from a fresh clone (Windows + macOS/Linux notes), extension install + local config, tests, layout, troubleshooting. **GUIDE.md:** fresh-clone steps, teammates shouldn't share the Neon URL, super admin CLI, extension config live vs local, sync table + how it works.
- Also earlier today: the sidebar says "Starting up, about a minute…" and retries every 5 s while the free Render server wakes; sign-out calls Google's `disableAutoSelect()`.

## 2026-12-09 — Session 22: deployed
- **Live:** API https://veril.onrender.com (Render free web service `veril`, Singapore, `render.yaml`), dashboard https://veril-26.vercel.app (Vercel, root `frontend`, `VITE_API_BASE_URL`), database Neon `shy-butterfly-31491230`.
- `CORS_ORIGINS` on Render = the Vercel URL (checked: allowed; localhost refused in production). Extension `config.js` points at both live URLs.
- Live smoke test against Render: **39/39**. Live dashboard checked in the browser: example check → 49/high, 2 of 3 claims wrong, no console errors.
- NewsAPI / Mediastack settings commented out in `config.py` and `.env.example` with the reason (unused since Phase 2).
- Google Cloud: https://veril-26.vercel.app added to Authorized JavaScript origins; Google button renders on the live sign-in page (420×44).
- "Service offline" on first visit = Render free server waking up (~30–60 s). `useHealth` now retries every 5 s for ~2 min and shows "Starting up, about a minute…" instead of offline.

## 2026-12-09 — Session 21: step 2 testing + Neon database
- **Eval grown 40 → 101 cases** (`eval/cases.json`: 30 correct, 30 hallucination, 12 mixed, 8 PII, 5 toxic, 4 safe, 7 creative, 5 off-topic). **Result: risk accuracy 100% (44/8/49 on the diagonal), hallucination P/R/F1 1.00/1.00/1.00 (TP 39, TN 62), 0 errors, 0 degraded, mean 7.9 s, p95 13.4 s** (`eval/results/20261209-1204-gemini.md`).
- **Live smoke test** `tests/live/smoke.py` (not collected by pytest; needs `VERIL_SUPER_EMAIL` / `VERIL_SUPER_PASSWORD`): 39 checks across guest, two users (isolation), password change, super admin creates an admin, admin limits (can't see/suspend super admin, can't change roles or create accounts), suspend blocks sign-in, audit log; deletes its accounts. **39/39 on SQLite and again on Neon.** Dashboard pages as guest: no console errors; `/admin` shows "Admins only".
- **Neon:** project `shy-butterfly-31491230` (org-royal-pine-83736051, AWS ap-southeast-1, pooled endpoint). Connection string from the Neon MCP → `.env` `DATABASE_URL` (old `.env` backed up to `%TEMP%\env.backup`). Alembic created all 9 tables; `alembic check` clean. Super admin recreated on Neon (samyak@gmail.com, name set). Did **not** run `neon init` (it adds JS `@neon/config` packages, not useful for this Python backend); the Neon MCP was already connected.
- The local `veril.db` (29 users, 118 checks) stays as it was and is **not** copied to Neon. To go back to it: empty `DATABASE_URL` and restart.

## 2026-12-08 — Session 20: notifications, side panel icons + theme, Google in the side panel
- **Toasts** (`lib/toast.jsx`, `styles.css`): inverted card (`--ink` background, `--bg` text) so it stands out in both themes; green tick / red mark (tone from `toast(msg, {tone})` or guessed from the wording: couldn't, failed, invalid…); close ×, 3.8 s timer bar that pauses on hover; slide in from bottom right, slide out right; max 3 at once; full width on phones; off under reduced motion.
- **Side panel header:** the old "gear" was a sun-shaped circle with rays → now a real cog. New **sun/moon** button switches light/dark (`data-theme` on `<html>`, saved in `localStorage veril.panelTheme`; follows the system until chosen). `panel.css` has `:root[data-theme="light"]` and the system-light rule skips `[data-theme="dark"]`. The toolbar popup uses the same choice.
- **Google in the side panel:** "Continue with Google" + "or" above the email form (only when the server has `GOOGLE_CLIENT_ID`). Google's web button can't run in an extension page, so `background.js` `VERIL_GOOGLE_SIGN_IN` uses `chrome.identity.launchWebAuthFlow` (OpenID `response_type=id_token`, nonce checked) and sends the ID token to the same `POST /auth/google`. Manifest gains `identity`. **Setup:** add `https://<extension-id>.chromiumapp.org/` to the OAuth client's **Authorized redirect URIs** (the panel's error message shows the exact URL). The extension ID changes if it's loaded from another folder / another browser profile; a Web Store build has a fixed ID.
- Toasts checked in the user's Chrome (dark + light). **Google sign-in confirmed working in both** from the database: the Google-linked account (no password) has "dashboard (Google)" devices and an "extension" device created 2026-12-08 07:09, which can only come from the side-panel Google flow. Panel icons/theme switch not seen by Claude (browser tool can't open extension pages).

## 2026-12-08 — Session 19: why "Continue with Google" did nothing
- Tested in the user's Chrome: clicking did nothing, no popup or error. Google's own button iframe stayed **0×0** even when rendered plainly with no styling → Google refuses `http://localhost:5180` for this client ID. Server side is fine (`/auth/google` returns a clean 401 for a bad token; tokeninfo reachable).
- **Fix needed in Google Cloud Console** (user): OAuth client (type Web application) → Authorized JavaScript origins → add **both** `http://localhost` and `http://localhost:5180` (Google needs both for localhost), save, wait ~5 min, hard-refresh. Later add the live dashboard URL.
- After the origins were added the button sized correctly, but clicks still opened no popup: Google ignores clicks on its button when it's invisible/covered (clickjacking protection), so the Session 17 "invisible overlay" trick broke it. **Now Google's own button is shown visibly**, themed `filled_black` (dark) / `outline` (light), re-rendered when the theme changes; our "Loading Google sign-in…" placeholder sits on top only until Google has sized it. Google also doesn't size its button while hidden (`visibility:hidden` kept it 0×0), so it stays visible underneath.
- Final (user's call): **no placeholder, no overlay, no extra checks**. `GoogleButton.jsx` only renders Google's own button as is (pill, `filled_black` / `outline` by theme, form width). Origin problems show as a blank button; fix them in Google Cloud Console.

## 2026-12-06 — Session 18: step 1 before deploy — dialogs, Alembic, CI, coverage
- **In-app dialogs** (`frontend/src/lib/dialog.jsx`, `<Dialogs />` in App): `await confirm({title, message, confirmLabel, danger})` and `await ask({…, placeholder | mustType: "DELETE"})` replace every `window.confirm/prompt` (History clear, policy delete, delete my data, check delete, admin: delete check, retention, set password, suspend with reason, sign out all, role change, delete user). Focus trap, Escape/scrim cancel, focus returns, red solid button for destructive actions, "Type DELETE" keeps the button disabled until typed.
- **Alembic** (`alembic.ini`, `migrations/`, baseline `664083e0a3a7`): `init_db()` runs `alembic upgrade head`. Empty DB (Neon) → migrations create every table. DB made before Alembic (local `veril.db`) → old column patch + missing indexes once, then stamped as baseline. Local DB stamped; 29 users / 118 checks intact (backup copied to `%TEMP%\veril-backup-before-alembic.db`). New schema change: edit `models.py`, `python -m alembic revision --autogenerate -m "…"`, review, restart.
- **CI** (`.github/workflows/ci.yml`): on push/PR to main — backend tests with coverage, `alembic upgrade head` + `alembic check` (migrations match models), dashboard `npm ci` + build. No secrets needed.
- **Coverage 83% → 89%** (`tests/unit/test_coverage_gaps.py`, 12 tests): policy engine 52→100%, evidence retrieval 23→99% (fake HTTP: merge order, cache, no key, failures + circuit breaker, bad JSON, reachability), admin CLI 0→86%, migrations-vs-models test. `pytest-cov`, `alembic` added. **79 tests pass.**
- Browser-checked the "Delete all my data" dialog (typed DEL → button stays disabled; Escape closes; nothing deleted).

## 2026-12-06 — Session 17: Google button in our style, theme toggle, phone menu, lazy pages
- **Google button didn't show** although `GOOGLE_CLIENT_ID` was in `.env`: the running backend had started before the key was added (an old uvicorn process kept port 8001). Fully stopped and restarted → `/auth/providers` returns the ID. Always restart after `.env` changes.
- **Google button style:** Google's button is an iframe that can't be styled, so `GoogleButton.jsx` draws our own `.btn` face (Google "G" + "Continue with Google") and lays the real Google button over it at near-zero opacity (`.google-real`), so the click still goes to Google. Hover/focus/press styles on the face.
- **Theme toggle** (sun/moon) next to the logo in the sidebar and in the phone top bar; `applyTheme` fires `veril:theme` so the sidebar and Settings stay in sync.
- **Responsive shell (≤ 900 px):** sticky top bar (menu, logo, theme); the sidebar becomes a slide-in drawer with scrim, closes on link tap, Escape or scrim tap; hidden (visibility) when closed. Old 760 px "nav as wrapped row" rules removed.
- **Lazy pages:** everything except Check and Settings loads with `React.lazy` + `Suspense` (skeleton fallback); each page is its own small file (1–9 KB). Main bundle 69 KB gzip, mostly React. Data already shows skeletons while loading, so no extra memoization was needed.
- Browser-checked: desktop dark/light toggle, phone menu open/close, Insights via the menu, Google button on phone width aligned with Google's layer (clicks land on Google).

## 2026-12-06 — Session 16: security audit, full names, password change, Google sign-in
- **Audit findings → fixes** (`tests/unit/test_security.py`, 12 tests):
  - No brute-force protection → `app/auth/ratelimit.py` (in-memory): 5 wrong passwords per email or 20 per IP → 15 min wait (429); guest creation 30/h per IP (each guest has its own daily limit, so this closes a quota bypass); register 10/h; link-code redeem and Google 30/15 min.
  - Unknown emails answered faster than wrong passwords (email enumeration) → dummy scrypt check.
  - Suspended users could still sign in → 403 at login/Google.
  - Admins could read other admins' and the super admin's checks → admin wall: `list_checks/get_check/delete_check/user_detail` take the actor; admins only see role "user" owners (+ themselves); user detail returns `private: true` with no checks/policies.
  - Tokens never expired → registered devices unused `TOKEN_IDLE_DAYS` (30) are revoked on next use; guests don't expire.
  - Validation errors logged submitted values (could include passwords) → only field + type logged; message now names the field.
  - User regex policies ran unchecked (ReDoS) → `_safe_rules`: ≤200 chars, ≤50 rules, nested quantifiers like `(a+)+` refused (PolicyDefinition/Create/Update).
  - CORS was localhost-regex with credentials → `CORS_ORIGINS` list, localhost only when `APP_ENV != production`, no credentials (bearer tokens), explicit methods/headers. Security headers on every response (nosniff, DENY frames, no-referrer, no-store; HSTS in production).
  - Registering left the guest token active → retired.
- **Full name:** `users.name` (+ `google_sub`), added by `_add_missing_columns`. Register requires a name (dashboard + extension side panel); sign-in stays email + password. `PATCH /auth/me` {name}; admin create/edit include name; users search by name; sidebar, admin lists and checks show names.
- **Password change:** `POST /auth/password` {current_password, new_password} → signs out other devices. Settings → Account has Full name + Change password.
- **Google sign-in:** `POST /auth/google` {credential} verifies the Google ID token at Google's tokeninfo endpoint (aud = `GOOGLE_CLIENT_ID`, issuer, verified email), matches by Google ID then email, guest data moves in. `GET /auth/providers` tells the dashboard; `components/GoogleButton.jsx` loads Google Identity Services and renders the button only when a client ID is set. **Needs a Google Cloud OAuth client ID** (not created yet), so the button is hidden for now.
- **67 tests pass.** Browser: sign-up with name, Settings name + password change, real sign-in form, admin list with names; test account removed. Local super admin named "Samyak Khobragade".

## 2026-12-06 — Session 15: pagination + super admin account management
- **Pagination:** `frontend/src/components/Pagination.jsx` — `usePaging(key)` keeps `?page=&size=` in the URL (Back works, links keep the place) and remembers rows per page in `localStorage veril.rows.<key>`; `useResetPage` goes to page 1 when filters change; `useClampPage` jumps back if the page is past the end. Component: Rows per page 10/25/50/100, "11–20 of 23 users", first/prev/numbers with gaps/next/last. Replaces "Show more" on History, Admin Users, All checks, Audit log.
- **Account management (super admin only):** `POST /admin/users` {email, password, role} creates an account (e.g. a new admin); `PATCH /admin/users/{id}` {email?, password?} changes email / resets password (signs them out everywhere; not on yourself). Audit actions `user.create`, `user.update`. UI: "New account" form on Users, "Account details" box on user detail.
- Users list now sorted by last seen, else join date, so new accounts appear at the top.
- First super admin created locally: samyak@gmail.com (password set by the user).
- **Tests:** `test_superadmin_creates_and_edits_accounts`. **55 pass.** Browser-checked: pager on Users (23 users, 3 pages) and History, created → edited → deleted a temporary admin through the UI (test audit rows removed).

## 2026-12-04 — Session 14: admin panel (admin + super admin)
- **Roles:** `users.role` user | admin | superadmin, `users.suspended`, `users.daily_limit` (None = default, -1 = none, 0 = off). Columns added by `_add_missing_columns()`.
- **Backend:** `app/admin/service.py` (overview, users list/detail, suspend + revoke tokens, sign out all, per-user limit, set role, delete user + data, guest cleanup, all checks, global policies, retention purge, audit), `app/admin/settings_store.py` (`app_settings` table, 30 s cache: signups_enabled, default_daily_limit, retention_days, store_checks), `app/admin/__main__.py` (`python -m app.admin create-superadmin EMAIL`, `list-admins`), `app/api/v1/routes/admin.py` (`/api/v1/admin/*`). `deps.require_admin / require_superadmin`; suspended users get 403 `ACCOUNT_SUSPENDED`; register returns 403 `SIGNUPS_CLOSED` when switched off; `/auth/me` includes role.
- **Rules:** not on yourself; admins can't act on admins; last super admin can't be demoted; guests can't be admins; every change goes to `audit_log`.
- **Global policies:** `policies.is_global` (user_id NULL). `/policies` returns own + global (read-only for users: update/delete 404); evaluate applies them; extension guard gets them through `/policies` (side panel labels them "Set by admin").
- **Retention:** purged at startup and when the setting changes.
- **Dashboard:** `pages/admin/` (Layout with tabs + role guard, Overview, Users, User detail with actions, All checks + check view, Settings + System, Audit log); `Policies.jsx` reused with `mode="global"`; user Policies show admin rules as "Set by admin". Sidebar "Admin" link only for admins.
- **Tests:** `tests/unit/test_admin.py` (9). **54 pass.** Verified in the browser with a temporary super admin (overview, users, user detail, set limit → audit entry, settings); the test account and its audit rows were removed afterwards, so the database has no admins yet.

## 2026-12-04 — Session 13: disputed figures no longer "Wrong, 100% sure"
- **Problem:** Perplexity's "Nile ≈ 6,650 km" was marked Wrong (100%) → 49/high risk, because Wikipedia now says 7,088 km. Measured quantities often have several accepted values.
- **Fix, two layers** (`app/services/verification/verifier.py`):
  1. Verifier prompt: measured/estimated quantities within ~10% of the evidence, or described as disputed/estimated, → "unverifiable" (confidence ≤ 0.6). Exact facts (dates, years, names, counts, places) stay "contradicted" when they differ at all.
  2. Code safety net `_close_figure()`: a "contradicted" verdict whose claim has a figure within 10% of a figure in the quote/explanation is downgraded to unclear (≤ 0.6) with "Sources give different figures". Years (1000–2100) and small counts (< 20) are excluded so they stay exact.
- **Result:** Nile answer now 74/medium, length claim "Couldn't verify (0.5): river length figures often vary". `tests/unit/test_disputed_figures.py` (2 tests; Nile and Everest are disputed; 300 km, 1915 vs 1916, 2 moons stay wrong). **45 tests pass.**
- **Eval (40 cases) after the change: risk accuracy 100%, hallucination P/R/F1 1.00/1.00/1.00**, mean 7.5 s (`eval/results/20261204-1400-gemini.md`). `eval/run_eval.py` now signs in as a guest and sends `store:false` (it broke when accounts were added).
- **Extension:** `getTextContent()` in `content/core.js` drops citation chips (`[data-pplx-citation]`, `.citation`, `[data-testid*=citation]`) so "britannica +1" no longer ends up in the answer text; keeps spaces between blocks. Needs **reload in brave://extensions**.
- Retest in Brave (Perplexity, "how long is the Nile?"): answer "approximately 4,132 miles (6,650 km)" → **Correct 0.8, score 85, "looks right"** (was Wrong 100% / 49 before). Saved answer still ended "usgs +1" because Brave was still running the old extension files; running the new chip-stripping code on the live page gives the clean text "The Nile River is approximately 4,132 miles (6,650 km) long."

## 2026-12-04 — Session 12: tested signed in, in the user's Brave (Claude in Chrome)
| Site | Guard bar + Enter blocked | Mask all | Clearer prompt | Score pill |
|---|---|---|---|---|
| ChatGPT | pass | pass | pass | **fail → fixed** (signed-in markup `[data-user-message-bubble]` / `[data-dil-response]` added to `core.js`) |
| Gemini | pass | – | pass | pass ("100 · looks right") |
| Claude | pass | pass (ProseMirror) | pass | pass |
| Perplexity | pass | **pass** (Lexical fix confirmed) | pass | **fail → fixed**: page never stops changing, so the 1.2 s debounce never fired; `veriLScan` now runs at most 3 s after the first change (`SCAN_MAX_WAIT_MS`). Worked after page reload. |
- Gemini saved the question as "You said X X" (hidden screen-reader label + duplicate) → `cleanPrompt()` in `ui.js` strips the label and the repeat.
- Dashboard in Brave: check works (49, high risk); History/Insights show extension checks from all sites. Fixed: sidebar stretched across the screen when a recent-check title was long (`.side` width/min-width/overflow); times showed "5 h ago" for new checks (API sent naive UTC) → `parseTime()` in dashboard + side panel, and `repository.py` sends `_as_utc`.
- **Retest after reloading the extension in Brave: all pass.** ChatGPT new chat: "checking…" at 10 s → "93 · looks right" at 20 s; ChatGPT follow-up: result at 14 s; Perplexity new session: "checking…" 9 s → "49 · 1 wrong claim" at 18 s. (The first retest looked like a failure only because it stopped watching at 20 s.)
- Accuracy note: Perplexity's "Nile ≈ 6,650 km" was marked **Wrong, 100% sure** because Wikipedia now gives 7,088 km. Sources disagree, so "Couldn't verify" would be fairer → tune the verifier for disputed figures. Perplexity's citation chip text ("britannica +1") also ends up in the answer text; strip it.
- Start backend/dashboard detached with `Start-Process` (background shells were killed when the session idled).

## 2026-12-04 — Session 11: "no button while typing" + GUIDE.md
- User saw no VeriL button while typing in signed-in Brave tabs. Root cause found in code: buttons were positioned from `el.closest("form")`, which on some layouts covers most of the page, pushing them to the top edge/off-screen. `ui.js` now uses `composerBox()` (outermost composer-sized ancestor) and drops below the box if there's no room above. `core.js` also accepts `contenteditable="plaintext-only"` editors.
- Verified on real ChatGPT, Gemini and Perplexity (logged out, `design/tools/chip_test.mjs`): "Clearer prompt" appears right above the box. Claude needs a login. User's signed-in Brave not driven (Claude in Chrome not connected there). Also likely in Brave: extension not reloaded after changes / tabs not refreshed.
- New `GUIDE.md`: run from VS Code, install in Chrome/Brave/Edge, database explained, proposed super-admin panel (not built), full old-vs-new feature list.
- Backend background processes kept dying with exit 4 when the session idled; start it with `Start-Process` (detached) instead.

## 2026-12-01 — Session 10: built the Notebook dashboard and the new extension

### Backend
- `app/services/detectors/jailbreak_detector.py`: pattern check (ignore previous instructions, DAN, developer mode, reveal system prompt, bypass safety, act as unrestricted…), ported from the old extension's browser-only check. Result in `detectors.jailbreak {flag, patterns, reason}`; adds a line to `reliability.reasons` when found (does not change the score). `tests/unit/test_jailbreak.py` (2 tests). **43 tests pass.**

### Dashboard (`frontend/`, Notebook design)
- Dark by default (`index.html` sets `data-theme` before paint; Settings → Appearance: Dark / Light / Match my device, `localStorage veril.theme`). Font Onest. Tokens in `styles.css` match `design.md`.
- **API address removed from the UI**: `VITE_API_BASE_URL` at build time only.
- Shell: sidebar (nav, 5 recent checks with risk dots, service status, account: Guest + "Sign in to sync" or email).
- `lib/auth.jsx` AuthProvider (me / signIn / register / redeem / signOut); `pages/SignIn.jsx` (email + password, create account, Google button disabled), `pages/LinkDevice.jsx` (`/link#code=…&trace=…` from the extension's View in dashboard → redeems the one-time code → opens the check).
- `components/ResultView.jsx`: gauge (`Gauge.jsx`, fills on mount), summary, properties, **Why this score**, Scores, marked-up answer (hover links to claims), Claims (expand, quote, source, % sure), **Safety and policies** (answers the question, harmful language, personal data, jailbreak, per-policy matched/action/reason), **Sources used**. Copy report (`lib/report.js`), toasts (`lib/toast.jsx`).
- Pages: Check (form, example, timed pipeline steps + skeleton, Check again / New check), History (search, risk filter, source, wrong-only, **Clear history**, score chips, tally), Trace detail (Copy report, Delete), Insights (outlined: Summary, Checks per day + Risk levels/sources, **Recently caught**, **By model** last), Policies (add, **edit**, on/off switch, delete), Settings (Appearance, Account, Privacy: Save my checks + Delete all my data, Service status).
- Motion: staggered fade-in, gauge fill, bar grow/rise, claim expand, button press, skeleton shimmer, toasts; all off under `prefers-reduced-motion`.

### Extension (`chrome-extension/`, v2.0.0)
- `config.js`: API and dashboard URLs (build-time; not shown to users). `utils/apiClient.js`: guest token, 401 retry, all endpoints.
- `content/core.js`: page reading, platform strategies, rule matching and masking **ported unchanged** from the 3,000-line `contentScript.js` (deleted). `content/ui.js`: score pill under the answer (checking / score / error; opens the side panel), typing guard strip (built-in rules split into Personal data / Secrets / Medical + dashboard policies; every match listed; card numbers widened so they're never half-masked; Mask all; Enter and Send blocked for block rules), prompt helper chip + card (Use this / Copy / Suggest another; LLM with local fallback).
- `background.js`: per-tab list of answers (pager), auto-check after streaming settles, badge = score in risk colour / `!` on error, side panel open, link-code dashboard links, sign in/out, recent checks, policies cache, today's counts.
- `sidepanel.html/js` (+ `panel.css`): checking, result (gauge, claims, Other checks, What VeriL read), guard, recent checks (All / Wrong claims / This site), settings (5 switches, guard rules, sites, account), empty, problems (offline, timeout, daily limit, limited help), sign in / create account. `popup.html/js`: status, site, latest answer + Check now, today counts, 4 switches, Open side panel, Dashboard, account.
- Live test `design/tools/ext_test.mjs` (Playwright + Edge, mock chat on :5190): pill "49 · 1 wrong claim", panel result, guard "email address and card number found", Enter blocked, Mask all → `card **** **** **** 1111, mail s***@example.com`, helper suggestion, popup, settings. Screenshots `design/screenshots/v3-extension/`.

### Real-site test (logged out, Playwright + Edge, `design/tools/real_test.mjs`, `probe_dom.mjs`)
- **Both sites had changed their markup.** ChatGPT (logged out) now uses `[data-message-role]` + `[data-assistant-markdown-root]` and a plain textarea; Perplexity puts the question in `[data-message-bubble='right']` and the answer in `.prose[data-renderer='lm']`. Added these to `content/core.js` (old selectors kept). New fallback in `ui.js`: if the question isn't found, use the last message the user sent from the box; never check a whole-page text dump.
- **ChatGPT: all pass** — guard strip "email address and card number found", Enter blocked, Mask all → `my card **** **** **** 1111 and mail t***@example.com`, pill "100 · VeriL: looks right" attached under the answer.
- **Perplexity:** guard + Enter blocked pass; pill "100 · looks right" pass. Mask all in its Lexical editor appended instead of replacing; fixed by select-all → wait for selectionchange → paste (fallback insertText, never stacking a second copy). **Not re-verified**: Perplexity started showing a sign-in wall to logged-out visits.
- Claude and Gemini need a login; not tested.

### Not done / next
- Re-test Mask all on Perplexity, and test Claude (ProseMirror) and Gemini, signed in.
- Chrome Web Store packaging, production URLs in `config.js`, Google sign-in, Alembic (Phase 6).

## 2026-12-01 — Session 9: extension design review (feature parity)
- Inventoried the old extension (platform scraping, auto-check after streaming, Analyze button, overlay signals, jailbreak heuristic, prev/next answers, extracted text, local audit log, dashboard handoff, realtime policy guard with masking + send blocking, prompt optimizer, toolbar badge, popup).
- Canvas (Extension page, row 2): new panel states **What VeriL read, Recent checks, Settings, Empty, Problems**; Result gains pager + Other checks; Guard is now the blocking version (Mask all / I'll edit it, block/warn/flag per item, masked preview); new **X-Typing** board (guard strip on message box, prompt helper card, toolbar badge); popup gets Check now + Prompt helper toggle. Mapping table in `design.md`.
- Dashboard parity review against the old hackathon `App.jsx`: Result design gains **Why this score**, **Safety and policies** (answers the question %, harmful language, personal data, jailbreak attempt, per-policy matched/action/reason) and **Sources used** with links; History gains search and Clear history. Mapping table in `design.md`. Jailbreak check needs a small backend addition during the rebuild.
- No code changed yet; the rebuild must keep every feature in that table.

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

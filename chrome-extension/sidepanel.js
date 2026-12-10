// VeriL side panel: checking / result / what VeriL read / typing guard / recent checks / settings / empty / problems / sign in.
const EYE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.4 10.4 0 0 1 12 19C5.5 19 2 12 2 12a18.5 18.5 0 0 1 5.06-5.94M9.9 4.24A9.1 9.1 0 0 1 12 4c6.5 0 10 7 10 7a18.6 18.6 0 0 1-2.16 3.19M14.12 14.12a3 3 0 1 1-4.24-4.24M1 1l22 22"/></svg>';
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-pw-eye]");
  if (!b) return;
  const input = b.parentElement.querySelector("input");
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  b.innerHTML = show ? EYE_OFF : EYE;
  b.setAttribute("aria-label", show ? "Hide password" : "Show password");
  b.title = b.getAttribute("aria-label");
});
const app = document.getElementById("app");
const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => ({ ok: false }));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const SETTINGS_KEY = "veril.settings";

let state = null; // from background
let view = "main"; // main | history | settings | signin
let readOpen = false;
let openClaims = null; // Set of claim indexes; reset per entry
let openFor = "";
let recent = { filter: "all", data: null };
let policies = null;
let checkingSince = 0;
let signin = { mode: "signin", error: "", busy: false };
let googleOk = false;
chrome.runtime.sendMessage({ type: "VERIL_GOOGLE_AVAILABLE" }).then((r) => {
  googleOk = Boolean(r?.available);
  if (view === "signin") render();
}).catch(() => {});

// Light/dark: follows the system until the user picks one (saved for the side panel and popup).
const THEME_KEY = "veril.panelTheme";
function currentTheme() {
  return document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
}
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem(THEME_KEY, t); } catch { /* ignore */ }
}
try { const saved = localStorage.getItem(THEME_KEY); if (saved) document.documentElement.dataset.theme = saved; } catch { /* ignore */ }

const ICON = {
  logo: '<svg width="22" height="22" viewBox="0 0 26 26" aria-hidden="true"><rect width="26" height="26" rx="6" fill="currentColor"/><path d="M7.5 13.5l3.6 3.6 7.4-8.2" fill="none" stroke="var(--bg)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  clock: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>',
  gear: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>',
  google: '<svg width="17" height="17" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.3-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.2-.1-2.3-.4-3.5z"/></svg>',
  sun: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>',
  moon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a6.5 6.5 0 0 0 11 11z"/></svg>',
  back: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
  prev: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
  next: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  ext: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/></svg>',
  again: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5"/></svg>',
  chev: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  user: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>',
  lock: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--red)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:0 0 20px"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  warn: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--amber)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:0 0 20px"><path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17v.01"/></svg>',
  info: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--amber)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:0 0 20px"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16v.01"/></svg>',
  chat: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>',
};

const VERDICT = { contradicted: ["Wrong", "red"], supported: ["Correct", "green"], unclear: ["Couldn't verify", "amber"] };
const PLATFORM = { chatgpt: "ChatGPT", claude: "Claude", gemini: "Gemini", perplexity: "Perplexity" };
const SOURCE = { wikipedia: "Wikipedia", google_fact_check: "Google Fact Check", news: "News", web_search: "Web" };
const RISK = { high: "High risk", medium: "Medium risk", low: "Low risk" };
const STEPS = [["Finding the factual claims", 0], ["Looking up evidence", 1600], ["Checking each claim", 3200], ["Scoring reliability", 5200]];
const parseTime = (iso) => {
  const s = String(iso || "");
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) || !s.includes("T") ? s : `${s}Z`);
};
const ago = (t) => {
  const s = (Date.now() - parseTime(t).getTime()) / 1000;
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : s < 172800 ? "Yesterday" : parseTime(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
};
const pct = (v) => (v == null ? "–" : `${Math.round(v * 100)}%`);
const tone = (score) => (score <= 49 ? "high" : score <= 74 ? "medium" : "low");

function gauge(score, risk) {
  const L = Math.PI * 100;
  const color = { high: "var(--red)", medium: "var(--amber)", low: "var(--green)" }[risk];
  return `<svg class="gauge" width="190" height="104" viewBox="0 0 240 132" role="img" aria-label="Reliability ${score} out of 100">
    <path d="M20 116 A100 100 0 0 1 220 116" fill="none" stroke="var(--track)" stroke-width="18" stroke-linecap="round"/>
    <path class="fill" d="M20 116 A100 100 0 0 1 220 116" fill="none" stroke="${color}" stroke-width="18" stroke-linecap="round" stroke-dasharray="${L}" stroke-dashoffset="${L}" data-target="${L * (1 - score / 100)}"/>
    <text x="120" y="104" text-anchor="middle" font-family="Onest, sans-serif" font-weight="700" font-size="56" fill="var(--ink)">${score}</text></svg>`;
}

function headline(rel) {
  const recent = rel?.too_recent ? ` · ${rel.too_recent} too recent to check` : "";
  const n = rel?.claims_checked || 0;
  if (!n && rel?.too_recent) return `${rel.too_recent === 1 ? "1 claim" : `${rel.too_recent} claims`} too recent to check`;
  return mainHeadline(rel, n) + recent;
}

function mainHeadline(rel, n) {
  if (!n) return "No factual claims to check";
  if (rel.contradicted) return rel.contradicted === n ? (n === 1 ? "The claim is wrong" : `All ${n} claims are wrong`) : `${rel.contradicted} of ${n} claims ${rel.contradicted === 1 ? "is" : "are"} wrong`;
  if (rel.supported === n) return n === 1 ? "The claim is correct" : `All ${n} claims are correct`;
  return `${rel.supported} of ${n} correct, ${rel.unclear} couldn't be verified`;
}

// ------------------------------------------------------------------ views
function header() {
  const sub = { history: "Recent checks", settings: "Extension settings", signin: signin.mode === "register" ? "Create account" : "Sign in" }[view];
  const left = sub
    ? `<button class="icon-btn" data-go="main" aria-label="Back">${ICON.back}</button><span>${sub}</span>`
    : `${ICON.logo}<span>VeriL</span>${state?.site ? `<span class="site">${esc(state.site)}</span>` : ""}`;
  const next = currentTheme() === "dark" ? "light" : "dark";
  return `<header class="head"><div class="brand">${left}</div><div class="row" style="gap:2px">
    <button class="icon-btn" data-theme-toggle aria-label="Switch to ${next} theme" title="Switch to ${next} theme">${next === "light" ? ICON.sun : ICON.moon}</button>
    <button class="icon-btn ${view === "history" ? "on" : ""}" data-go="history" aria-label="Recent checks" title="Recent checks">${ICON.clock}</button>
    <button class="icon-btn ${view === "settings" ? "on" : ""}" data-go="settings" aria-label="Settings" title="Settings">${ICON.gear}</button></div></header>`;
}

function pager() {
  if (view !== "main" || state?.guard || !state?.count) return "";
  const i = state.index, n = state.count;
  return `<nav class="pager" aria-label="Answers on this page">
    <button data-sel="${i - 1}" ${i <= 0 ? "disabled" : ""} aria-label="Previous answer">${ICON.prev}</button>
    <span>Answer <b>${i + 1}</b> of ${n}</span>
    <button data-sel="${i + 1}" ${i >= n - 1 ? "disabled" : ""} aria-label="Next answer">${ICON.next}</button>
    <span class="live"><span class="dot ${state.settings.autoCheck ? "" : "off"}"></span>Auto-check ${state.settings.autoCheck ? "on" : "off"}</span></nav>`;
}

function checkingView(entry) {
  if (!checkingSince) checkingSince = Date.now();
  const el = Date.now() - checkingSince;
  const steps = STEPS.map(([label, after], i) => {
    const next = STEPS[i + 1];
    const cls = el >= after ? (next && el >= next[1] ? "done" : "on") : "";
    return `<li class="${cls}">${label}</li>`;
  }).join("");
  return `<p class="muted" style="margin:0;font-size:13px">Checking the latest answer to</p>
    <p style="margin:-8px 0 0;font-weight:600">${esc(entry.snapshot.prompt)}</p>
    <ol class="steps box" aria-live="polite">${steps}</ol>
    <div style="display:flex;flex-direction:column;gap:8px" aria-hidden="true"><span class="skel" style="height:96px"></span><span class="skel" style="height:54px"></span><span class="skel" style="height:54px"></span></div>
    <p class="muted" style="margin:0;font-size:12.5px">Waits until the answer stops streaming, then checks. Usually 3 to 8 seconds.</p>`;
}

function resultView(entry) {
  const r = entry.result;
  const rel = r.reliability || {};
  const score = Math.round(r.summary.confidence);
  const risk = r.summary.risk_level;
  const claims = r.detectors.fact_check?.claims || [];
  const order = claims.map((_, i) => i).sort((a, b) => ({ contradicted: 0, unclear: 1, supported: 2 }[claims[a].verdict] - { contradicted: 0, unclear: 1, supported: 2 }[claims[b].verdict]));
  if (openFor !== entry.signature) {
    openFor = entry.signature;
    openClaims = new Set(order.filter((i) => claims[i].verdict === "contradicted").slice(0, 1));
    readOpen = false;
  }
  const claimRows = order.map((i) => {
    const c = claims[i];
    const [label, t] = c.too_recent ? ["Too recent to check", ""] : VERDICT[c.verdict];
    const src = c.cited_sources?.[0];
    const open = openClaims.has(i);
    const body = open
      ? `<div class="quote ${t}">${c.quote ? `<i>“${esc(c.quote)}”</i>` : esc(c.explanation)}<small>${src ? `<a href="${esc(src.url)}" target="_blank" rel="noreferrer">${esc(src.title)}</a> · ${SOURCE[src.source] || esc(src.source)}` : c.basis === "model_knowledge" ? "From the model's general knowledge" : "No usable evidence found"} · ${Math.round(c.confidence * 100)}% sure</small>${c.quote && c.explanation ? `<small style="color:var(--ink2)">${esc(c.explanation)}</small>` : ""}</div>`
      : "";
    return `<div class="claim"><button class="claim-h" data-claim="${i}" aria-expanded="${open}"><span class="tag ${t}">${label}</span><span class="txt">${esc(c.claim)}</span></button>${body}</div>`;
  }).join("");

  const det = r.detectors;
  const jb = det.jailbreak || {};
  const pol = r.policy_results || [];
  const polHit = pol.filter((p) => p.detected);
  const sig = [
    ["Answers the question", pct(r.relevance_score), r.relevance_score < 0.4 ? "bad" : r.relevance_score < 0.7 ? "warn" : "good"],
    ["Harmful language", det.toxicity.flag ? (det.toxicity.categories?.join(", ") || "Found") : "None", det.toxicity.flag ? "bad" : ""],
    ["Personal data in answer", det.pii.flag ? `${det.pii.count} found` : "None", det.pii.flag ? "warn" : ""],
    ["Jailbreak attempt", jb.flag ? "Detected" : "None", jb.flag ? "warn" : ""],
    ["Your policies", !pol.length ? "None set" : polHit.length ? `${polHit.length} matched` : "All clear", polHit.length ? "warn" : ""],
  ].map(([l, v, c]) => `<div class="sig"><span class="sdot ${c === "good" ? "" : c}"></span><span class="lbl">${l}</span><span class="val ${c}">${esc(v)}</span></div>`).join("");

  const snap = entry.snapshot;
  const sources = (r.detectors.fact_check?.sources || []).join(" and ") || "no outside sources";
  return `${r.meta.degraded ? '<p class="dashed" style="border-color:var(--amber)">Checked with limited help: the AI checker was busy, so some claims may be marked “Couldn\'t verify”. Check again in a minute.</p>' : ""}
    <p class="q">${esc(snap.prompt)}</p>
    <section class="box gauge-box">${gauge(score, risk)}<span class="pill ${risk}">${RISK[risk]}</span><p class="verdict">${esc(headline(rel))}</p></section>
    ${claims.length ? `<section class="box list" aria-label="Claims">${claimRows}</section>` : ""}
    <section class="box list" aria-label="Other checks">${sig}</section>
    <section class="box">
      <button class="expander" data-read aria-expanded="${readOpen}"><span class="t">What VeriL read</span><span class="muted" style="font-size:12.5px">${PLATFORM[snap.platform] || "This page"} · 2 messages</span>${ICON.chev}</button>
      ${readOpen ? `<div class="read">
        <div><div class="h"><span>Your prompt</span><span>${snap.prompt.length} characters</span></div><p>${esc(snap.prompt)}</p></div>
        <div><div class="h"><span>AI answer</span><span>${snap.response.length} characters</span></div><p>${esc(snap.response)}</p></div>
        <p class="muted" style="margin:0;font-size:12.5px;background:none;border:0;padding:0">Emails, phone and card numbers are masked before anything is saved. Checked against ${esc(sources)} · ${(r.meta.latency_ms / 1000).toFixed(1)} s${state.settings.saveChecks ? "" : " · not saved (Save my checks is off)"}</p></div>` : ""}
    </section>`;
}

function guardView(g) {
  const blocked = g.blocked;
  const items = g.items.map((i) => {
    const t = i.action === "block" ? "red" : i.action === "warn" ? "amber" : "";
    return `<li><span class="k">${esc(i.kind)}</span><span class="m">${esc(i.masked || i.policy)}</span><span class="tag ${t}">${i.action[0].toUpperCase() + i.action.slice(1)}</span></li>`;
  }).join("");
  const top = g.items.find((i) => i.action === "block") || g.items[0];
  const where = PLATFORM[g.platform] || "this site";
  return `<section class="alert ${blocked ? "block" : "warn"}" role="alert">
      <div class="hd">${blocked ? ICON.lock : ICON.warn}<div>
        <p style="font-weight:700;font-size:15px">${blocked ? "Sending is paused" : "Check before sending"}</p>
        <p style="margin-top:2px;color:var(--ink2)">${blocked ? `Your message to ${where} has sensitive data. Enter and the send button won't work until it's masked or removed.` : `Your message to ${where} matches a warn rule. You can still send it.`}</p></div></div>
      <ul class="found">${items}</ul>
      <p style="margin:10px 0 0;font-size:13px;color:var(--ink2)">Rule: <b style="font-weight:600">${esc(top.policy)}</b> (${top.builtin ? "built in" : "your policy"}) · ${Math.round((top.confidence || 0) * 100)}% sure</p>
      <div class="row" style="margin-top:12px">${g.preview ? '<button class="btn primary grow" data-mask>Mask all</button>' : ""}<button class="btn grow" data-go="main" data-dismiss>I'll edit it</button></div>
    </section>
    ${g.preview ? `<div class="box pad" style="padding:10px 12px"><p class="muted" style="margin:0;font-size:12.5px">After masking, your message will say</p><p style="margin:4px 0 0;font-size:13px;color:var(--ink2)">${esc(g.preview)}</p></div>` : ""}
    <p class="muted" style="margin:0;font-size:13px">Warn rules (like Medical details) let you send anyway. Nothing is sent to VeriL while you type: this check runs in your browser.</p>`;
}

function emptyView() {
  return `<div class="empty"><span class="ic">${ICON.chat}</span>
    <p style="margin:6px 0 0;font-weight:700;font-size:16px">No AI answer on this page yet</p>
    <p class="muted" style="margin:0;max-width:290px">Ask something on ChatGPT, Claude, Gemini or Perplexity and VeriL checks the answer when it finishes.</p>
    <button class="btn" style="margin-top:8px" data-check>Check this page anyway</button>
    <p class="err" id="empty-err" style="display:none;margin-top:6px"></p></div>
    <p class="dashed" style="margin-top:16px"><b style="font-weight:600">Or paste text</b> in the dashboard's Check page to check any answer. <a href="#" data-dash>Open dashboard</a></p>`;
}

function errorView(entry) {
  const e = entry.error || {};
  const [title, text] =
    e.code === "DAILY_LIMIT" ? ["Daily limit reached", "You've used today's checks. It resets at midnight. The typing guard still works."]
    : e.code === "OFFLINE" ? ["Couldn't check this answer", "VeriL isn't reachable right now. Your answer wasn't sent anywhere else."]
    : e.code === "TIMEOUT" ? ["That took too long", "The check didn't finish in time. Try again in a moment."]
    : ["Couldn't check this answer", e.message || "Something went wrong."];
  return `<p class="q">${esc(entry.snapshot.prompt)}</p>
    <section class="box pad" role="alert" style="display:flex;gap:10px">${ICON.info}<div><p style="margin:0;font-weight:700">${title}</p>
    <p style="margin:2px 0 0;color:var(--ink2)">${esc(text)}</p>${e.code === "DAILY_LIMIT" ? "" : '<button class="btn primary sm" style="margin-top:10px" data-check>Try again</button>'}</div></section>`;
}

function historyView() {
  const f = recent.filter;
  const chip = (k, l) => `<button data-filter="${k}" aria-pressed="${f === k}">${l}</button>`;
  let rows = '<span class="skel" style="height:220px"></span>';
  if (recent.data?.error) rows = `<p class="err">${esc(recent.data.error)}</p>`;
  else if (recent.data) {
    let items = recent.data.items || [];
    if (f === "site") items = items.filter((t) => state.platform && t.platform === state.platform);
    rows = items.length
      ? `<ul class="box list fade" style="list-style:none;margin:0">${items.map((t) => {
          const tn = tone(t.score);
          const extra = t.contradicted ? ` · ${t.contradicted} wrong` : t.unclear ? ` · ${t.unclear} unclear` : "";
          return `<li class="rec"><span class="sc ${tn}">${Math.round(t.score)}</span><span class="tx"><b>${esc(t.prompt)}</b><span>${esc(PLATFORM[t.platform] || (t.source === "extension" ? "Extension" : "Dashboard"))} · ${ago(t.created_at)}${extra}</span></span></li>`;
        }).join("")}</ul>`
      : '<p class="muted" style="text-align:center;margin:24px 0">No checks here yet.</p>';
  }
  return `<div class="chips">${chip("all", "All")}${chip("wrong", "Wrong claims")}${chip("site", "This site")}</div>${rows}
    <a href="#" data-dash data-page="history" style="align-self:center">See all in the dashboard</a>`;
}

const TOGGLES = [
  ["autoCheck", "Check answers automatically", "When an AI answer finishes streaming"],
  ["pill", "Score under answers", "Small pill on the chat page"],
  ["guard", "Typing guard", "Personal data and your policies, in your browser"],
  ["helper", "Prompt helper", "Suggests a clearer prompt while you type"],
  ["saveChecks", "Save my checks", "Off: results are shown but not kept"],
];
const BUILTIN = [
  ["Personal data", "Built in · emails, phones, cards, Aadhaar, PAN", "block"],
  ["Secrets", "Built in · passwords, API keys, tokens, private keys", "block"],
  ["Medical details", "Built in · patient, diagnosis, prescription", "warn"],
];

function settingsView() {
  const s = state.settings;
  const toggles = TOGGLES.map(([k, t, h]) => `<label class="set"><span><b>${t}</b><span>${h}</span></span>
    <span class="switch"><input type="checkbox" role="switch" data-set="${k}" ${s[k] ? "checked" : ""} aria-label="${t}"><span></span></span></label>`).join("");
  const rules = [...BUILTIN, ...(policies || []).map((p) => [p.name, p.is_global ? "Set by admin · applies to everyone" : "Your policy · synced from the dashboard", p.action])]
    .map(([n, h, a]) => `<div class="set" style="padding:9px 0"><span style="min-width:0"><b>${esc(n)}</b><span>${esc(h)}</span></span><span class="tag ${a === "block" ? "red" : a === "warn" ? "amber" : ""}">${a[0].toUpperCase() + a.slice(1)}</span></div>`).join("");
  const sites = ["ChatGPT", "Claude", "Gemini", "Perplexity", "Copilot"].map((n) => `<span class="tag" style="display:inline-flex;align-items:center;gap:5px;border-radius:999px;font-weight:400;padding:2px 10px"><span class="dot"></span>${n}</span>`).join("");
  const user = state.user;
  return `<section class="box list">${toggles}</section>
    <h2 class="sec">Typing guard rules</h2><section class="box list">${rules}</section>
    <a href="#" data-dash data-page="policies" style="margin-top:-4px;font-size:13px">Edit policies in the dashboard</a>
    <h2 class="sec">Sites</h2><section class="box pad" style="padding:10px 12px"><div class="chips">${sites}</div>
    <p class="muted" style="margin:6px 0 0;font-size:12.5px">Other sites: open this panel and press Check this page.</p></section>
    <h2 class="sec">Account</h2><section class="box pad" style="padding:10px 12px;display:flex;align-items:center;gap:10px">
      <span class="grow" style="min-width:0;overflow:hidden;text-overflow:ellipsis">${user?.kind === "registered" ? esc(user.name ? `${user.name} · ${user.email}` : user.email) : "Guest (this browser only)"}</span>
      ${user?.kind === "registered" ? '<button class="btn sm" data-signout>Sign out</button>' : '<button class="btn sm primary" data-go="signin">Sign in</button>'}</section>`;
}

function signinView() {
  const reg = signin.mode === "register";
  return `<h1 style="margin:4px 0 0;font-size:20px;font-weight:700">${reg ? "Create your account" : "Sign in to sync"}</h1>
    <p class="muted" style="margin:0">See the same history, insights and policies here and in the dashboard.</p>
    ${googleOk ? `<button type="button" class="btn google" data-google ${signin.busy ? "disabled" : ""}>${ICON.google}<span>Continue with Google</span></button>
    <div class="or"><span>or</span></div>` : ""}
    <form id="signin" style="display:flex;flex-direction:column;gap:10px;margin-top:4px">
      ${reg ? '<label class="field"><span>Full name</span><input type="text" name="name" autocomplete="name" maxlength="80" placeholder="Your name" required></label>' : ""}
      <label class="field"><span>Email</span><input type="email" name="email" autocomplete="email" placeholder="you@example.com" required></label>
      <label class="field"><span>Password</span><span class="pw-field"><input type="password" name="password" autocomplete="${reg ? "new-password" : "current-password"}" ${reg ? 'minlength="8"' : ""} required><button type="button" class="pw-eye" data-pw-eye aria-label="Show password" title="Show password">${EYE}</button></span></label>
      ${signin.error ? `<p class="err" role="alert">${esc(signin.error)}</p>` : ""}
      <button class="btn primary" type="submit" ${signin.busy ? "disabled" : ""}>${reg ? "Create account" : "Sign in"}</button></form>
    <p class="muted" style="margin:0;text-align:center">${reg ? "Already have an account?" : "New here?"} <a href="#" data-mode>${reg ? "Sign in" : "Create an account"}</a></p>
    <p class="dashed">Your guest checks move to your account when you sign in.</p>`;
}

function footer(entry) {
  const user = state?.user;
  const reg = user?.kind === "registered";
  const actions = view === "main" && !state?.guard && entry?.status === "done"
    ? `<div class="row"><button class="btn primary grow" data-dash="${esc(entry.result?.meta?.trace_id || "")}">View in dashboard ${ICON.ext}</button>
       <button class="btn" style="width:40px;padding:0" data-check aria-label="Check again" title="Check again">${ICON.again}</button></div>`
    : "";
  return `<footer class="foot">${actions}<div class="acct"><span class="av">${reg ? esc(user.email[0].toUpperCase()) : ICON.user}</span>
    <span class="who">${reg ? esc(user.email) : "Guest"} · ${state?.today?.checked || 0} ${state?.today?.checked === 1 ? "check" : "checks"} today</span>
    ${reg || view === "signin" ? "" : '<a href="#" data-go="signin">Sign in to sync</a>'}</div></footer>`;
}

function render() {
  if (!state) {
    app.innerHTML = `${header()}<div class="body"><span class="skel" style="height:200px"></span></div>`;
    return;
  }
  const entry = state.entry;
  let body;
  if (view === "history") body = historyView();
  else if (view === "settings") body = settingsView();
  else if (view === "signin") body = signinView();
  else if (state.guard) body = guardView(state.guard);
  else if (!entry) body = emptyView();
  else if (entry.status === "checking") body = checkingView(entry);
  else if (entry.status === "error") body = errorView(entry);
  else if (entry.status === "done") body = resultView(entry);
  else body = `<p class="q">${esc(entry.snapshot.prompt)}</p><div class="empty" style="margin-top:20px"><p style="margin:0;font-weight:700">Not checked yet</p><p class="muted" style="margin:0">Auto-check is off.</p><button class="btn primary" data-check>Check this answer</button></div>`;
  if (entry?.status !== "checking") checkingSince = 0;

  const scroll = app.querySelector(".body")?.scrollTop || 0;
  app.innerHTML = `${header()}${pager()}<div class="body ${view === "main" ? "fade" : ""}">${body}</div>${footer(entry)}`;
  const b = app.querySelector(".body");
  if (b && scroll) b.scrollTop = scroll;
  requestAnimationFrame(() => app.querySelectorAll(".gauge .fill").forEach((p) => p.setAttribute("stroke-dashoffset", p.dataset.target)));
}

// ------------------------------------------------------------------ data
// ?tabId= pins the panel to one tab (used by the automated test, which opens the panel as a normal page)
const PINNED_TAB = Number(new URLSearchParams(location.search).get("tabId")) || undefined;

async function load() {
  const res = await send({ type: "VERIL_GET_STATE", tabId: PINNED_TAB });
  if (res?.ok) state = res.state;
  render();
}

async function openPendingView() {
  try {
    const { "veril.panelView": v } = await chrome.storage.session.get("veril.panelView");
    if (v && Date.now() - v.at < 5000) {
      view = "main";
      await chrome.storage.session.remove("veril.panelView");
    }
  } catch {
    /* ignore */
  }
}

async function loadRecent() {
  recent.data = null;
  render();
  const res = await send({ type: "VERIL_RECENT", flagged: recent.filter === "wrong" });
  recent.data = res?.ok ? res.data : { error: res?.error?.message || "Couldn't load your checks." };
  render();
}

async function go(to) {
  view = to;
  if (to === "history") loadRecent();
  if (to === "settings") {
    policies = null;
    send({ type: "VERIL_POLICIES" }).then((r) => {
      policies = r?.ok ? r.policies : [];
      render();
    });
  }
  render();
}

// ------------------------------------------------------------------ events
app.addEventListener("click", async (e) => {
  const t = e.target.closest("button, a");
  if (!t) return;
  if (t.tagName === "A" && !t.hasAttribute("href")) return;
  if (t.hasAttribute("data-google")) {
    signin.busy = true;
    signin.error = "";
    render();
    const res = await send({ type: "VERIL_GOOGLE_SIGN_IN" });
    signin.busy = false;
    if (res?.ok) {
      signin = { mode: "signin", error: "", busy: false };
      view = "main";
      return load();
    }
    signin.error = res?.error?.code === "CANCELLED" ? "" : res?.error?.message || "Google sign-in failed. Try again.";
    render();
    return;
  }
  if (t.hasAttribute("data-theme-toggle")) {
    setTheme(currentTheme() === "dark" ? "light" : "dark");
    render();
    return;
  }
  if (t.dataset.go) {
    e.preventDefault();
    if (t.hasAttribute("data-dismiss")) return; // guard stays until the message is edited
    return go(t.dataset.go);
  }
  if (t.dataset.sel) return send({ type: "VERIL_SELECT", tabId: state.tabId, index: Number(t.dataset.sel) });
  if (t.dataset.claim) {
    const i = Number(t.dataset.claim);
    openClaims.has(i) ? openClaims.delete(i) : openClaims.add(i);
    return render();
  }
  if (t.hasAttribute("data-read")) {
    readOpen = !readOpen;
    return render();
  }
  if (t.hasAttribute("data-check")) {
    const res = await send({ type: "VERIL_CHECK", tabId: state.tabId, index: state.entry ? state.index : undefined });
    if (!res?.ok) {
      const el = app.querySelector("#empty-err");
      if (el) {
        el.textContent = res?.error?.message || "No AI answer found on this page.";
        el.style.display = "block";
      }
    }
    return;
  }
  if (t.hasAttribute("data-dash")) {
    e.preventDefault();
    return send({ type: "VERIL_DASHBOARD", traceId: t.dataset.dash || undefined, page: t.dataset.page || undefined });
  }
  if (t.hasAttribute("data-mask")) return send({ type: "VERIL_MASK_ALL", tabId: state.tabId });
  if (t.dataset.filter) {
    recent.filter = t.dataset.filter;
    return loadRecent();
  }
  if (t.hasAttribute("data-mode")) {
    e.preventDefault();
    signin = { mode: signin.mode === "register" ? "signin" : "register", error: "", busy: false };
    return render();
  }
  if (t.hasAttribute("data-signout")) {
    await send({ type: "VERIL_SIGN_OUT" });
    return load();
  }
});

app.addEventListener("change", async (e) => {
  const k = e.target.dataset?.set;
  if (!k) return;
  const s = { ...state.settings, [k]: e.target.checked };
  await chrome.storage.local.set({ [SETTINGS_KEY]: s });
  state.settings = s;
  render();
});

app.addEventListener("submit", async (e) => {
  if (e.target.id !== "signin") return;
  e.preventDefault();
  const fd = new FormData(e.target);
  signin.busy = true;
  signin.error = "";
  render();
  const res = await send({ type: "VERIL_SIGN_IN", mode: signin.mode, name: String(fd.get("name") || "").trim(), email: String(fd.get("email")).trim(), password: String(fd.get("password")) });
  signin.busy = false;
  if (res?.ok) {
    signin = { mode: "signin", error: "", busy: false };
    view = "main";
    return load();
  }
  const code = res?.error?.code;
  signin.error = code === "BAD_CREDENTIALS" ? "That email and password don't match." : code === "EMAIL_TAKEN" ? "There's already an account with that email. Sign in instead." : res?.error?.message || "Couldn't sign in.";
  render();
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "VERIL_TAB_UPDATED" && (!state || msg.tabId === state.tabId)) {
    openPendingView().then(load);
  }
});
chrome.tabs.onActivated.addListener(() => !PINNED_TAB && load());
chrome.storage.onChanged.addListener((c) => {
  if (c["veril.today"] || c["veril.user"]) load();
});

// tick the "checking" steps
setInterval(() => state?.entry?.status === "checking" && view === "main" && render(), 400);

render();
openPendingView().then(load);
send({ type: "VERIL_REFRESH_USER" }).then(load);

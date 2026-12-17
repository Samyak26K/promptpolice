import { currentTheme, setThemeChoice, updateThemeButtons, watchTheme } from "./utils/theme.js";
// Same light/dark choice as the side panel and the dashboard.
const SUN = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>';
const MOON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a6.5 6.5 0 0 0 11 11z"/></svg>';
// VeriL toolbar popup: status, latest answer + Check now, today's counts, quick switches, open side panel / dashboard.
const app = document.getElementById("app");
const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => ({ ok: false }));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const SETTINGS_KEY = "veril.settings";
const SUPPORTED = ["chatgpt.com", "chat.openai.com", "claude.ai", "gemini.google.com", "perplexity.ai", "copilot.microsoft.com"];
const TOGGLES = [
  ["autoCheck", "Check answers automatically", "When an AI answer finishes"],
  ["guard", "Warn me while I type", "Personal data and your policies"],
  ["pill", "Show the score under answers", "Small pill on the chat page"],
  ["helper", "Prompt helper", "Suggests a clearer prompt"],
];

let state = null;
let health = null;
let note = "";

function ago(t) {
  const s = (Date.now() - t) / 1000;
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`;
}

function latest() {
  const e = state?.entry;
  if (!e) return `<div class="box pad" style="padding:10px 12px;display:flex;align-items:center;gap:10px"><span class="grow muted">No answer checked on this page yet</span><button class="btn sm" data-check>Check now</button></div>`;
  if (e.status === "checking") return `<div class="box pad" style="padding:10px 12px"><span class="muted">Checking the latest answer…</span></div>`;
  if (e.status === "error") return `<div class="box pad" style="padding:10px 12px;display:flex;align-items:center;gap:10px"><span class="grow">Couldn't check: ${esc(e.error?.message || "error")}</span><button class="btn sm" data-check>Try again</button></div>`;
  if (e.status !== "done") return `<div class="box pad" style="padding:10px 12px;display:flex;align-items:center;gap:10px"><span class="grow">Latest answer not checked</span><button class="btn sm" data-check>Check now</button></div>`;
  const r = e.result;
  const score = Math.round(r.summary.confidence);
  const risk = r.summary.risk_level;
  const wrong = r.reliability?.contradicted || 0;
  const line = wrong ? `${wrong} wrong claim${wrong === 1 ? "" : "s"}` : r.reliability?.claims_checked ? "Looks right" : "Nothing to fact-check";
  return `<div class="box" style="display:flex;align-items:center;gap:10px;padding:10px 12px">
    <span class="${risk}" style="flex:0 0 34px;height:34px;border-radius:8px;font-weight:700;display:flex;align-items:center;justify-content:center">${score}</span>
    <span class="grow" style="min-width:0"><b style="display:block;font-weight:600">Latest answer: ${line}</b><span class="muted" style="font-size:12.5px">${ago(e.checkedAt)}</span></span>
    <button class="btn sm" data-check>Check now</button></div>`;
}

function render() {
  const site = state?.site || "";
  const supported = SUPPORTED.some((h) => site.endsWith(h));
  const up = health?.backend === "running";
  const s = state?.settings || {};
  const user = state?.user;
  const reg = user?.kind === "registered";
  const next = currentTheme() === "dark" ? "light" : "dark";
  app.innerHTML = `
    <header class="head"><div class="brand"><svg width="22" height="22" viewBox="0 0 26 26" aria-hidden="true"><rect width="26" height="26" rx="6" fill="currentColor"/><path d="M7.5 13.5l3.6 3.6 7.4-8.2" fill="none" stroke="var(--bg)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>VeriL</div>
      <span class="muted" style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;margin-left:auto"><span class="dot ${health && !up ? "off" : ""}" style="${health && !up ? "background:var(--red)" : ""}"></span>${!health ? "Connecting…" : up ? "Working" : "Offline"}</span>
      <button class="icon-btn" data-theme-toggle aria-label="Switch to ${next} theme" title="Switch to ${next} theme">${next === "light" ? SUN : MOON}</button></header>
    <div class="body" style="padding:12px 14px;gap:10px">
      <div class="box" style="display:flex;align-items:center;gap:10px;padding:10px 12px">
        ${supported ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--green)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16v.01"/></svg>'}
        <span><b style="font-weight:600">${esc(site || "This page")}</b><span class="muted">${supported ? " is supported" : site ? ": use Check now" : ""}</span></span></div>
      ${latest()}
      ${note ? `<p class="err">${esc(note)}</p>` : ""}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div class="stat"><div>Checked today</div><div>${state?.today?.checked || 0}</div></div>
        <div class="stat"><div>Had wrong claims</div><div style="color:var(--red)">${state?.today?.wrong || 0}</div></div></div>
      <div class="list" style="padding:0">${TOGGLES.map(([k, t, h]) => `<label class="set"><span><b>${t}</b><span>${h}</span></span>
        <span class="switch"><input type="checkbox" role="switch" data-set="${k}" ${s[k] ? "checked" : ""} aria-label="${t}"><span></span></span></label>`).join("")}</div>
    </div>
    <footer class="foot" style="padding:10px 14px">
      <div class="row"><button class="btn primary grow" data-panel>Open side panel</button><button class="btn grow" data-dash>Dashboard</button></div>
      <div class="acct"><span class="who">${reg ? esc(user.email) : "Guest"} · ${state?.today?.checked || 0} today</span>${reg ? "" : '<a href="#" data-signin>Sign in to sync</a>'}</div>
    </footer>`;
}

app.addEventListener("click", async (e) => {
  const t = e.target.closest("button, a");
  if (!t) return;
  if (t.hasAttribute("data-theme-toggle")) {
    await setThemeChoice(currentTheme() === "dark" ? "light" : "dark");
    return updateThemeButtons(SUN, MOON);
  }
  if (t.hasAttribute("data-check")) {
    note = "";
    const res = await send({ type: "VERIL_CHECK", tabId: state?.tabId });
    if (!res?.ok) note = res?.error?.message || "Couldn't check this page.";
    return load();
  }
  if (t.hasAttribute("data-panel") || t.hasAttribute("data-signin")) {
    e.preventDefault();
    const win = await chrome.windows.getCurrent();
    await chrome.sidePanel.open({ windowId: win.id });
    return window.close();
  }
  if (t.hasAttribute("data-dash")) {
    await send({ type: "VERIL_DASHBOARD", traceId: state?.entry?.result?.meta?.trace_id });
    return window.close();
  }
});

app.addEventListener("change", async (e) => {
  const k = e.target.dataset?.set;
  if (!k) return;
  const s = { ...state.settings, [k]: e.target.checked };
  await chrome.storage.local.set({ [SETTINGS_KEY]: s });
  state.settings = s;
});

async function load() {
  const res = await send({ type: "VERIL_GET_STATE" });
  if (res?.ok) state = res.state;
  render();
}

chrome.runtime.onMessage.addListener((m) => m?.type === "VERIL_TAB_UPDATED" && load());
watchTheme(() => updateThemeButtons(SUN, MOON));
render();
load();
send({ type: "VERIL_HEALTH" }).then((r) => {
  health = r?.ok ? r.health : { backend: "down" };
  render();
});

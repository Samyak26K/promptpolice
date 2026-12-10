// VeriL background service worker: per-tab answers + results, badge, side panel, account, dashboard links.
import { DASHBOARD_URL } from "./config.js";
import { ApiError, api, setToken } from "./utils/apiClient.js";

const SETTINGS_KEY = "veril.settings";
const DEFAULT_SETTINGS = { autoCheck: true, pill: true, guard: true, helper: true, saveChecks: true };
const MAX_ENTRIES = 20;
const tabs = new Map(); // tabId -> { entries: [], index, guard, platform, site }

function tabState(tabId) {
  if (!tabs.has(tabId)) tabs.set(tabId, { entries: [], index: -1, guard: null, platform: "", site: "" });
  return tabs.get(tabId);
}

async function getSettings() {
  const s = await chrome.storage.local.get(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...(s?.[SETTINGS_KEY] || {}) };
}

function errorEnvelope(e) {
  if (e instanceof ApiError) return { code: e.code, message: e.message, status: e.status };
  return { code: e?.code || "REQUEST_FAILED", message: e?.message || "Something went wrong.", status: 0 };
}

// ---------- today's counts (shown in popup + panel footer) ----------
const today = () => new Date().toISOString().slice(0, 10);
async function bumpToday(result) {
  const key = "veril.today";
  const s = (await chrome.storage.local.get(key))?.[key] || {};
  const d = s.date === today() ? s : { date: today(), checked: 0, wrong: 0 };
  d.checked += 1;
  if (result?.reliability?.contradicted) d.wrong += 1;
  await chrome.storage.local.set({ [key]: d });
}
async function getToday() {
  const s = (await chrome.storage.local.get("veril.today"))?.["veril.today"];
  return s?.date === today() ? s : { date: today(), checked: 0, wrong: 0 };
}

// ---------- badge ----------
const BADGE = { high: "#DC4C40", medium: "#C98A12", low: "#2F9E63" };
async function updateBadge(tabId, entry) {
  try {
    if (!entry || entry.status === "checking") return chrome.action.setBadgeText({ tabId, text: entry ? "…" : "" });
    if (entry.status === "error") {
      await chrome.action.setBadgeText({ tabId, text: "!" });
      return chrome.action.setBadgeBackgroundColor({ tabId, color: "#DC4C40" });
    }
    const score = Math.round(entry.result?.summary?.confidence ?? 0);
    await chrome.action.setBadgeText({ tabId, text: String(score) });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE[entry.result?.summary?.risk_level] || "#5B9BF0" });
  } catch {
    /* tab closed */
  }
}

// ---------- notify ----------
function broadcast(tabId) {
  chrome.runtime.sendMessage({ type: "VERIL_TAB_UPDATED", tabId }).catch(() => {});
}
function pillPayload(entry) {
  if (!entry) return null;
  const r = entry.result;
  return {
    signature: entry.signature,
    status: entry.status,
    score: r ? Math.round(r.summary.confidence) : null,
    risk: r?.summary?.risk_level || null,
    contradicted: r?.reliability?.contradicted || 0,
    unclear: r?.reliability?.unclear || 0,
    claims: r?.reliability?.claims_checked || 0,
  };
}
async function notifyTab(tabId, entry) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "VERIL_RESULT", payload: pillPayload(entry) });
  } catch {
    /* no content script */
  }
}

// ---------- checking ----------
function upsertEntry(tabId, snapshot) {
  const st = tabState(tabId);
  st.platform = snapshot.platform || st.platform;
  let i = st.entries.findIndex((e) => e.signature === snapshot.signature);
  if (i < 0) {
    st.entries.push({ signature: snapshot.signature, snapshot, status: "idle", result: null, error: null, checkedAt: 0 });
    if (st.entries.length > MAX_ENTRIES) st.entries.shift();
    i = st.entries.length - 1;
  }
  st.index = i;
  return st.entries[i];
}

async function runCheck(tabId, entry) {
  const settings = await getSettings();
  entry.status = "checking";
  entry.error = null;
  await updateBadge(tabId, entry);
  notifyTab(tabId, entry);
  broadcast(tabId);
  try {
    const { prompt, response, platform } = entry.snapshot;
    entry.result = await api.evaluate({ prompt, response, platform: platform && platform !== "generic" ? platform : undefined, store: settings.saveChecks });
    entry.status = "done";
    entry.checkedAt = Date.now();
    await bumpToday(entry.result);
  } catch (e) {
    entry.status = "error";
    entry.error = errorEnvelope(e);
  }
  await updateBadge(tabId, entry);
  notifyTab(tabId, entry);
  broadcast(tabId);
  return entry;
}

async function snapshotFromTab(tabId) {
  try {
    const snap = await chrome.tabs.sendMessage(tabId, { type: "VERIL_GET_SNAPSHOT" });
    if (snap?.prompt || snap?.response) return snap;
  } catch {
    /* fall through */
  }
  // Pages without the content script (opened before install): read the page directly.
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const clean = (t) => String(t || "").replace(/\s+/g, " ").trim();
        const last = (sels) => {
          for (const s of sels) {
            const nodes = [...document.querySelectorAll(s)];
            for (let i = nodes.length - 1; i >= 0; i--) {
              const t = clean(nodes[i].innerText);
              if (t) return t;
            }
          }
          return "";
        };
        const prompt = last(["[data-message-author-role='user']", "[data-testid='user-message']", ".user-message"]);
        const response = last(["[data-message-author-role='assistant']", "[data-testid='assistant-message']", ".assistant-message", ".markdown", ".prose"]);
        return { prompt, response, signature: prompt + response, platform: "generic" };
      },
    });
    return result?.prompt || result?.response ? result : null;
  } catch {
    return null;
  }
}

async function activeTabId() {
  const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return t?.id ?? null;
}

async function stateFor(tabId) {
  const st = tabId != null ? tabState(tabId) : null;
  let site = "";
  try {
    const t = tabId != null ? await chrome.tabs.get(tabId) : null;
    site = t?.url ? new URL(t.url).hostname.replace(/^www\./, "") : "";
  } catch {
    /* ignore */
  }
  const entry = st && st.index >= 0 ? st.entries[st.index] : null;
  return {
    tabId,
    site,
    platform: st?.platform || "",
    index: st?.index ?? -1,
    count: st?.entries.length || 0,
    entry,
    guard: st?.guard || null,
    settings: await getSettings(),
    today: await getToday(),
    user: (await chrome.storage.local.get("veril.user"))?.["veril.user"] || null,
  };
}

async function refreshUser() {
  try {
    const me = await api.me();
    await chrome.storage.local.set({ "veril.user": me });
    return me;
  } catch {
    return null;
  }
}

// ---- Sign-in sync with the dashboard (same browser) --------------------------------------
// content/bridge.js runs on dashboard pages. Each side keeps its own token; to sign the other side
// in we hand over a one-time link code. "veril.authAt" = time of the last sign-in/out here;
// when the two sides disagree, the newer one wins.
const AT_KEY = "veril.authAt";
const DASHBOARD_TABS = ["https://veril-26.vercel.app/*", "http://localhost:5180/*", "http://127.0.0.1:5180/*"];
const getAuthAt = async () => Number((await chrome.storage.local.get(AT_KEY))?.[AT_KEY] || 0);
const setAuthAt = (at = Date.now()) => chrome.storage.local.set({ [AT_KEY]: at });

async function signInMessage(me) {
  if (me?.kind !== "registered") return null;
  const { code } = await api.linkCode();
  return { event: "signed-in", code, userId: me.id, at: await getAuthAt() };
}

/** Tell open dashboard tabs about a sign-in/out done in the extension (one link code per tab). */
async function syncToDashboards(signedIn) {
  try {
    const open = await chrome.tabs.query({ url: DASHBOARD_TABS });
    const me = signedIn ? await refreshUser() : null;
    for (const tab of open) {
      const msg = signedIn ? await signInMessage(me) : { event: "signed-out", at: await getAuthAt() };
      if (msg) chrome.tabs.sendMessage(tab.id, { type: "VERIL_SYNC_TO_DASHBOARD", msg }).catch(() => {});
    }
  } catch {
    /* dashboard tabs will catch up when they next load */
  }
}

async function localSignOut() {
  await api.logout().catch(() => {});
  await setToken("");
  await refreshUser();
  policyCache.at = 0;
}

let policyCache = { at: 0, items: [], builtin: null };
async function serverPolicies(force = false) {
  if (!force && Date.now() - policyCache.at < 5 * 60 * 1000) return policyCache.items;
  try {
    const [items, builtin] = await Promise.all([api.policies(), api.builtinRules().catch(() => null)]);
    policyCache = { at: Date.now(), items: items.filter((p) => p.enabled), builtin: builtin?.groups || policyCache.builtin };
  } catch {
    /* keep old cache */
  }
  return policyCache.items;
}

// ---------- messages ----------
const handlers = {
  async VERIL_SNAPSHOT(msg, sender) {
    const tabId = sender.tab?.id;
    if (tabId == null || !msg.snapshot?.signature) return { ok: false };
    const st = tabState(tabId);
    const exists = st.entries.find((e) => e.signature === msg.snapshot.signature);
    const entry = upsertEntry(tabId, msg.snapshot);
    const settings = await getSettings();
    if (!exists && settings.autoCheck && msg.snapshot.prompt && msg.snapshot.response) runCheck(tabId, entry);
    else {
      notifyTab(tabId, entry);
      broadcast(tabId);
    }
    return { ok: true };
  },

  async VERIL_CHECK(msg) {
    const tabId = msg.tabId ?? (await activeTabId());
    if (tabId == null) return { ok: false, error: { message: "No tab" } };
    const st = tabState(tabId);
    let entry = msg.index != null ? st.entries[msg.index] : null;
    if (!entry) {
      const snap = await snapshotFromTab(tabId);
      if (!snap) return { ok: false, error: { code: "NO_CHAT", message: "No AI answer found on this page." } };
      entry = upsertEntry(tabId, snap);
    } else st.index = msg.index;
    if (!entry.snapshot.prompt || !entry.snapshot.response) return { ok: false, error: { code: "NO_CHAT", message: "No complete question and answer found yet." } };
    runCheck(tabId, entry);
    return { ok: true };
  },

  async VERIL_SELECT(msg) {
    const st = tabState(msg.tabId);
    if (msg.index >= 0 && msg.index < st.entries.length) {
      st.index = msg.index;
      const entry = st.entries[msg.index];
      if (entry.status === "idle") runCheck(msg.tabId, entry);
      broadcast(msg.tabId);
    }
    return { ok: true };
  },

  async VERIL_GET_STATE(msg) {
    const tabId = msg.tabId ?? (await activeTabId());
    return { ok: true, state: await stateFor(tabId) };
  },

  async VERIL_OPEN_PANEL(msg, sender) {
    const tabId = sender.tab?.id ?? msg.tabId;
    // open() must be the first call: any await before it loses the user's click and Chrome/Brave refuse silently.
    const opening = chrome.sidePanel.open({ tabId });
    if (msg.view) chrome.storage.session.set({ "veril.panelView": { view: msg.view, at: Date.now() } }).catch(() => {});
    try {
      await opening;
      return { ok: true };
    } catch (e) {
      return { ok: false, error: errorEnvelope(e) };
    }
  },

  async VERIL_GUARD_STATE(msg, sender) {
    const tabId = sender.tab?.id;
    if (tabId == null) return { ok: false };
    tabState(tabId).guard = msg.guard && msg.guard.items?.length ? msg.guard : null;
    broadcast(tabId);
    return { ok: true };
  },

  async VERIL_MASK_ALL(msg) {
    try {
      await chrome.tabs.sendMessage(msg.tabId, { type: "VERIL_MASK_ALL" });
    } catch {
      /* ignore */
    }
    return { ok: true };
  },

  async VERIL_GUARD_POLICIES() {
    // builtin = the account's adjusted built-in rules (null = server unreachable: content script uses its defaults)
    return { ok: true, policies: await serverPolicies(), builtin: policyCache.builtin };
  },

  async VERIL_OPTIMIZE_PROMPT(msg) {
    try {
      const res = await api.optimize(msg.prompt, msg.timeoutMs || 12000);
      return { ok: true, optimizedPrompt: res.optimized_prompt };
    } catch (e) {
      return { ok: false, error: errorEnvelope(e) };
    }
  },

  async VERIL_DASHBOARD(msg) {
    let url = `${DASHBOARD_URL}/${msg.page || ""}`;
    try {
      const { code } = await api.linkCode();
      const hash = new URLSearchParams({ code, ...(msg.traceId ? { trace: msg.traceId } : {}), ...(msg.page ? { page: msg.page } : {}) });
      url = `${DASHBOARD_URL}/link#${hash}`;
    } catch {
      /* open the dashboard without signing it in */
    }
    await chrome.tabs.create({ url });
    return { ok: true };
  },

  async VERIL_RECENT(msg) {
    try {
      return { ok: true, data: await api.traces({ limit: 20, flagged: msg.flagged || undefined, q: msg.q || undefined }) };
    } catch (e) {
      return { ok: false, error: errorEnvelope(e) };
    }
  },

  async VERIL_POLICIES() {
    return { ok: true, policies: await serverPolicies(true) };
  },

  async VERIL_SIGN_IN(msg) {
    try {
      const res = msg.mode === "register" ? await api.register(msg.email, msg.password, msg.name) : await api.login(msg.email, msg.password);
      await setToken(res.token);
      await refreshUser();
      policyCache.at = 0;
      await setAuthAt();
      syncToDashboards(true);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: errorEnvelope(e) };
    }
  },

  async VERIL_GOOGLE_AVAILABLE() {
    try {
      const p = await api.providers();
      return { ok: true, available: Boolean(p.google_client_id) && Boolean(chrome.identity?.launchWebAuthFlow) };
    } catch {
      return { ok: true, available: false };
    }
  },

  // Google sign-in through Chrome's own sign-in window. Needs this redirect URL in the Google
  // OAuth client's "Authorized redirect URIs": chrome.identity.getRedirectURL() (https://<extension-id>.chromiumapp.org/).
  async VERIL_GOOGLE_SIGN_IN() {
    try {
      const { google_client_id: clientId } = await api.providers();
      if (!clientId) return { ok: false, error: { code: "GOOGLE_OFF", message: "Google sign-in isn't set up on the server." } };
      const nonce = crypto.randomUUID();
      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.search = new URLSearchParams({
        client_id: clientId,
        response_type: "id_token",
        redirect_uri: chrome.identity.getRedirectURL(),
        scope: "openid email profile",
        nonce,
        prompt: "select_account",
      }).toString();
      let back;
      try {
        back = await chrome.identity.launchWebAuthFlow({ url: url.toString(), interactive: true });
      } catch (e) {
        const msg = String(e?.message || e);
        if (/did not approve|cancel|closed/i.test(msg)) return { ok: false, error: { code: "CANCELLED", message: "" } };
        return { ok: false, error: { code: "GOOGLE_FLOW", message: `Google sign-in window failed. Add ${chrome.identity.getRedirectURL()} to Authorized redirect URIs of the Google OAuth client.` } };
      }
      const hash = new URLSearchParams(new URL(back).hash.slice(1));
      const idToken = hash.get("id_token");
      if (!idToken) return { ok: false, error: { code: "GOOGLE_FLOW", message: hash.get("error_description") || hash.get("error") || "Google didn't return a sign-in token." } };
      const payload = JSON.parse(atob(idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      if (payload.nonce !== nonce) return { ok: false, error: { code: "GOOGLE_FLOW", message: "Google sign-in check failed. Try again." } };
      const res = await api.google(idToken);
      await setToken(res.token);
      await refreshUser();
      policyCache.at = 0;
      await setAuthAt();
      syncToDashboards(true);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: errorEnvelope(e) };
    }
  },

  async VERIL_SIGN_OUT() {
    await localSignOut();
    await setAuthAt();
    syncToDashboards(false);
    return { ok: true };
  },

  // From content/bridge.js on a dashboard page. The reply (if any) is posted back to the page.
  async VERIL_SYNC_FROM_DASHBOARD({ msg }, sender) {
    if (!sender?.tab) return {};
    const me = (await chrome.storage.local.get("veril.user"))?.["veril.user"] || (await refreshUser());
    const mine = await getAuthAt();
    if (msg.event === "signed-in" && msg.code && msg.userId !== me?.id) {
      try {
        const res = await api.redeem(msg.code);
        await setToken(res.token);
        await refreshUser();
        policyCache.at = 0;
        await setAuthAt(msg.at || Date.now());
      } catch {
        /* expired code: ignore */
      }
      return {};
    }
    if (msg.event === "signed-out") {
      await setAuthAt(msg.at || Date.now());
      if (me?.kind === "registered") await localSignOut();
      return {};
    }
    if (msg.event === "hello") {
      if (msg.userId === me?.id || (!mine && !msg.at)) return {};
      if (mine >= (msg.at || 0)) {
        // The extension changed last: the dashboard follows it.
        if (me?.kind === "registered") return (await signInMessage(me)) || {};
        return msg.kind === "registered" ? { event: "signed-out", at: mine } : {};
      }
      // The dashboard changed last: the extension follows it.
      if (msg.kind === "registered") return { event: "request-code" };
      await setAuthAt(msg.at);
      if (me?.kind === "registered") await localSignOut();
      return {};
    }
    return {};
  },

  async VERIL_REFRESH_USER() {
    return { ok: true, user: await refreshUser() };
  },

  async VERIL_HEALTH() {
    try {
      return { ok: true, health: await api.health() };
    } catch (e) {
      return { ok: false, error: errorEnvelope(e) };
    }
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handler = handlers[msg?.type];
  if (!handler) return false;
  handler(msg, sender)
    .then(sendResponse)
    .catch((e) => sendResponse({ ok: false, error: errorEnvelope(e) }));
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => tabs.delete(tabId));
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.url) {
    // new conversation or page: start fresh
    const st = tabState(tabId);
    st.entries = [];
    st.index = -1;
    st.guard = null;
    updateBadge(tabId, null);
    broadcast(tabId);
  }
});

chrome.runtime.onInstalled.addListener(async () => {
  const s = await chrome.storage.local.get(SETTINGS_KEY);
  if (!s?.[SETTINGS_KEY]) await chrome.storage.local.set({ [SETTINGS_KEY]: DEFAULT_SETTINGS });
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  refreshUser();
});

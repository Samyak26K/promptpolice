// Runs only on VeriL dashboard pages (see "matches" in manifest.json).
// Passes sign-in / sign-out events between the dashboard page and the extension so both stay
// signed in to the same account in this browser. Tokens never pass through here: only one-time
// link codes (2 minutes, single use) and "signed-out" events.
(() => {
  if (window.__verilBridge) return;
  window.__verilBridge = true;

  // After the extension is reloaded or updated, a bridge left in an already-open tab is cut off
  // ("Extension context invalidated"): it then does nothing until the tab is refreshed.
  const alive = () => { try { return Boolean(chrome.runtime?.id); } catch { return false; } };
  const toPage = (msg) => window.postMessage({ veril: "from-ext", ...msg }, window.location.origin);

  // page -> extension
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== window.location.origin) return;
    if (e.data?.veril !== "to-ext") return;
    if (!alive()) return;
    const { veril, ...msg } = e.data;
    if (msg.event === "theme") return syncTheme(msg).catch(() => {});
    try {
      chrome.runtime
        .sendMessage({ type: "VERIL_SYNC_FROM_DASHBOARD", msg })
        .then((reply) => reply?.event && toPage(reply))
        .catch(() => {});
    } catch { /* extension reloaded */ }
  });

  // Light/dark: one choice for the dashboard, side panel and popup; the newest change wins.
  // The page sends its choice on load and on every change; the extension's is in storage.
  const THEME = "veril.themePref";
  const CHOICES = ["dark", "light", "system"];
  async function syncTheme({ choice, at }) {
    if (!CHOICES.includes(choice)) return;
    const saved = (await chrome.storage.local.get(THEME))[THEME];
    if (!saved || (at || 0) > (saved.at || 0)) {
      if (at) await chrome.storage.local.set({ [THEME]: { choice, at } });
    } else if (saved.choice !== choice || saved.at !== at) {
      toPage({ event: "theme", choice: saved.choice, at: saved.at });
    }
  }
  chrome.storage.onChanged.addListener((ch, area) => {
    const v = area === "local" && ch[THEME]?.newValue;
    if (v) toPage({ event: "theme", choice: v.choice, at: v.at });
  });

  // extension -> page (sign-in/out done in the side panel or popup)
  chrome.runtime.onMessage.addListener((m) => {
    if (m?.type === "VERIL_SYNC_TO_DASHBOARD" && m.msg) toPage(m.msg);
  });

  toPage({ event: "ready" });
})();

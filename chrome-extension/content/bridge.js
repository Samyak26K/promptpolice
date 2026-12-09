// Runs only on VeriL dashboard pages (see "matches" in manifest.json).
// Passes sign-in / sign-out events between the dashboard page and the extension so both stay
// signed in to the same account in this browser. Tokens never pass through here: only one-time
// link codes (2 minutes, single use) and "signed-out" events.
(() => {
  if (window.__verilBridge) return;
  window.__verilBridge = true;

  const toPage = (msg) => window.postMessage({ veril: "from-ext", ...msg }, window.location.origin);

  // page -> extension
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== window.location.origin) return;
    if (e.data?.veril !== "to-ext") return;
    const { veril, ...msg } = e.data;
    chrome.runtime
      .sendMessage({ type: "VERIL_SYNC_FROM_DASHBOARD", msg })
      .then((reply) => reply?.event && toPage(reply))
      .catch(() => {});
  });

  // extension -> page (sign-in/out done in the side panel or popup)
  chrome.runtime.onMessage.addListener((m) => {
    if (m?.type === "VERIL_SYNC_TO_DASHBOARD" && m.msg) toPage(m.msg);
  });

  toPage({ event: "ready" });
})();

/**
 * Keeps the dashboard and the VeriL extension (same browser) signed in to the same account.
 *
 * The extension injects content/bridge.js into dashboard pages. The page and the bridge talk with
 * window.postMessage:  page -> bridge: { veril: "to-ext", ... }   bridge -> page: { veril: "from-ext", ... }
 *
 * Each side still has its OWN token. To sign the other side in we hand it a one-time link code
 * (2 minutes, single use), exactly like "View in dashboard". Sign-out is just an event.
 * "veril.authAt" = time of the last sign-in/sign-out done here; when both sides disagree, the newer wins.
 *
 * Without the extension nothing happens: messages are posted and nobody answers.
 */
const AT_KEY = "veril.authAt";

export const authAt = () => Number(localStorage.getItem(AT_KEY) || 0);
export const markAuthAt = (at = Date.now()) => localStorage.setItem(AT_KEY, String(at));

export function postToExtension(msg) {
  window.postMessage({ veril: "to-ext", ...msg }, window.location.origin);
}

/** Listen for messages from the extension bridge. Returns an unsubscribe function. */
export function onExtensionMessage(handler) {
  const listener = (e) => {
    if (e.source !== window || e.origin !== window.location.origin) return;
    if (e.data?.veril !== "from-ext") return;
    handler(e.data);
  };
  window.addEventListener("message", listener);
  return () => window.removeEventListener("message", listener);
}

/**
 * Light/dark sync: tell the extension our theme choice on load; when it answers (or the user
 * switches in the side panel / popup) with a newer choice, apply it here without echoing back.
 */
export function startThemeSync(applyTheme) {
  const read = () => ({
    choice: localStorage.getItem("veril.theme") || "dark",
    at: Number(localStorage.getItem("veril.themeAt") || 0),
  });
  // Remember what THIS tab last showed: other dashboard tabs share localStorage, so it may
  // already hold the newer time even though this tab hasn't repainted yet.
  let shown = read().at;
  window.addEventListener("veril:theme", () => { shown = read().at; });
  const announce = () => postToExtension({ event: "theme", ...read() });
  onExtensionMessage((m) => {
    if (m.event === "ready") announce();
    else if (m.event === "theme" && ["dark", "light", "system"].includes(m.choice) && (m.at || 0) > shown) {
      shown = m.at;
      applyTheme(m.choice, { at: m.at, share: false });
    }
  });
  announce();
}

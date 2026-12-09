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

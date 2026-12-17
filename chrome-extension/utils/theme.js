// One light/dark choice for the side panel, the popup and the VeriL dashboard (same browser).
// Saved in chrome.storage.local "veril.themePref" = { choice: "dark" | "light" | "system", at }.
// content/bridge.js passes it to and from open dashboard tabs; the newest change wins.
// localStorage "veril.panelTheme" is only a copy so the page paints in the right theme at once.
export const PREF_KEY = "veril.themePref";
const CACHE_KEY = "veril.panelTheme";

export function paint(choice) {
  const root = document.documentElement;
  if (choice === "light" || choice === "dark") root.dataset.theme = choice;
  else delete root.dataset.theme; // "system": panel.css follows the device
  try {
    if (choice === "light" || choice === "dark") localStorage.setItem(CACHE_KEY, choice);
    else localStorage.removeItem(CACHE_KEY);
  } catch { /* ignore */ }
}

export function currentTheme() {
  return document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
}

export async function setThemeChoice(choice) {
  paint(choice);
  await chrome.storage.local.set({ [PREF_KEY]: { choice, at: Date.now() } });
}

/** Paint the saved choice now and repaint (calling onChange) whenever it changes anywhere. */
export function watchTheme(onChange) {
  try { const c = localStorage.getItem(CACHE_KEY); if (c) document.documentElement.dataset.theme = c; } catch { /* ignore */ }
  chrome.storage.local.get(PREF_KEY).then((r) => { if (r[PREF_KEY]) { paint(r[PREF_KEY].choice); onChange?.(); } });
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === "local" && ch[PREF_KEY]?.newValue) { paint(ch[PREF_KEY].newValue.choice); onChange?.(); }
  });
}

/** Update only the sun/moon button(s), so a theme change never rebuilds the page (typed text stays). */
export function updateThemeButtons(sun, moon) {
  const next = currentTheme() === "dark" ? "light" : "dark";
  for (const b of document.querySelectorAll("[data-theme-toggle]")) {
    b.innerHTML = next === "light" ? sun : moon;
    b.setAttribute("aria-label", `Switch to ${next} theme`);
    b.title = `Switch to ${next} theme`;
  }
}

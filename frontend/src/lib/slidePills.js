// Sliding highlight for the sidebar, admin tabs and segmented filters (same feel as the cafe POS navbar).
// Plain DOM + CSS transforms, no library. Finds the containers itself, so pages need no wiring.
// Before this runs (or without JS) the normal :hover / .active backgrounds still show.

const BOXES = ".nav, .tabs, .seg";
const ITEM = "a, button";
const ACTIVE = "a.active, [aria-pressed='true']";

function setup(box) {
  if (box.__pill) return box.__pill;
  const on = document.createElement("span");
  on.className = "pill-on";
  on.setAttribute("aria-hidden", "true");
  const hover = document.createElement("span");
  hover.className = "pill-hover";
  hover.setAttribute("aria-hidden", "true");
  box.append(hover, on);
  box.classList.add("has-pill");
  const state = { on, hover, placed: false };
  const hoverTo = (e) => {
    const item = e.target.closest?.(ITEM);
    if (!item || !box.contains(item) || box.classList.contains("tabs")) return;
    place(hover, item, !hover.classList.contains("show"));
    hover.classList.add("show");
  };
  box.addEventListener("pointerover", hoverTo);
  box.addEventListener("focusin", (e) => e.target.matches(":focus-visible") && hoverTo(e));
  box.addEventListener("pointerleave", () => hover.classList.remove("show"));
  box.addEventListener("focusout", () => hover.classList.remove("show"));
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => update(box)).observe(box);
  box.__pill = state;
  return state;
}

function place(pill, el, instant) {
  if (instant) pill.style.transition = "none";
  pill.style.width = `${el.offsetWidth}px`;
  pill.style.height = `${el.offsetHeight}px`;
  pill.style.transform = `translate(${el.offsetLeft}px, ${el.offsetTop}px)`;
  if (instant) {
    void pill.offsetWidth; // apply without animating, then allow transitions again
    pill.style.transition = "";
  }
}

function update(box, instant = false) {
  const s = setup(box);
  const active = box.querySelector(ACTIVE);
  if (!active || !active.offsetWidth) {
    s.on.classList.remove("show");
    return;
  }
  place(s.on, active, instant || !s.placed || !s.on.classList.contains("show")); // no slide on first paint
  s.on.classList.add("show");
  s.placed = true;
}

let queued = false;
function scan() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    document.querySelectorAll(BOXES).forEach((b) => update(b));
  });
}

export function startSlidePills() {
  scan();
  new MutationObserver((records) => {
    // ignore our own pill movements
    if (records.every((r) => r.target.classList?.contains("pill-on") || r.target.classList?.contains("pill-hover"))) return;
    scan();
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "aria-pressed"] });
  window.addEventListener("resize", () => document.querySelectorAll(BOXES).forEach((b) => update(b, true)));
  document.fonts?.ready.then(scan);
}

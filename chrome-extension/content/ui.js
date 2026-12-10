// VeriL content script, part 2: score pill under answers, typing guard strip, prompt helper.
// Uses the page-reading and rule-matching functions from content/core.js (same content-script scope).

const VERIL_SETTINGS_KEY = "veril.settings";
const VERIL_DEFAULTS = { autoCheck: true, pill: true, guard: true, helper: true, saveChecks: true };
let verilSettings = { ...VERIL_DEFAULTS };
let verilLastPill = null; // last VERIL_RESULT payload

// Built-in guard rules (same patterns as the hackathon extension, grouped like the design).
const BUILTIN_GUARD_RULES = [
  {
    name: "Personal data",
    builtin: true,
    rules: [
      "[a-zA-Z0-9._%+-]+@[a-z0-9.-]+\\.[a-z]{2,}",
      "\\b(?:\\+91[-\\s]?|0)?[6-9]\\d{9}\\b",
      "\\b(?:\\d[ -]*?){13,16}\\b",
      "\\b\\d{4}[ -]?\\d{4}[ -]?\\d{4}\\b",
      "\\b[A-Z]{5}[0-9]{4}[A-Z]{1}\\b",
    ],
    action: "block",
  },
  {
    name: "Secrets",
    builtin: true,
    rules: ["account number", "acc no", "credit card", "debit card", "\\b(?:pas+w(?:or)?d|pwd)\\b", "api key", "token", "auth", "private key", "secret"],
    action: "block",
  },
  { name: "Medical details", builtin: true, rules: ["patient", "diagnosis", "prescription", "medical record", "PHI"], action: "warn" },
];

const PII_LABEL = { email: "Email address", phone: "Phone number", card: "Card number", aadhaar: "Aadhaar number", pan: "PAN" };

const VERIL_CSS = `
:host { all: initial; }
* { box-sizing: border-box; font-family: "Onest", system-ui, -apple-system, "Segoe UI", sans-serif; }
.t { --bg:#17181A; --border:#2E3034; --ink:#E8E9EA; --ink2:#C9CCD0; --muted:#9A9EA4; --field:#1C1D20; --accent:#5B9BF0; --onAccent:#0E1726;
     --red:#F0776B; --redBg:#2A1B1A; --redLine:#5A2C27; --redInk:#F0B3AA; --amber:#E5B454; --amberBg:#2A2416; --amberLine:#4F4120; --amberInk:#EBCF8F;
     --green:#5CC28D; --greenBg:#18261D; --greenLine:#23432F; --greenInk:#9FDDBB; --chip:#24262A; }
.t[data-theme="light"] {
  --bg:#FCFBF8; --border:#E2DED5; --ink:#2B2F33; --ink2:#4A4F55; --muted:#5F6369; --field:#F6F4EF; --accent:#2563C9; --onAccent:#FFFFFF;
       --red:#B23A31; --redBg:#FBE9E7; --redLine:#F1C7C2; --redInk:#8E2C25; --amber:#8A5A0B; --amberBg:#FBF0D8; --amberLine:#EBD7A8; --amberInk:#6E4808;
       --green:#2F6E4B; --greenBg:#E7F2EB; --greenLine:#C5E0CF; --greenInk:#24553A; --chip:#EFECE6; }
button { font: inherit; cursor: pointer; }
button:active { transform: scale(.97); }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.pill { display:inline-flex; align-items:center; gap:8px; height:32px; padding:0 12px 0 5px; border-radius:999px; border:1px solid var(--border);
        background:var(--chip); color:var(--ink2); font-size:13px; font-weight:600; transition: opacity .2s ease, transform .2s ease; animation: in .25s ease both; }
.pill .n { min-width:22px; height:22px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:11px; font-weight:700; padding:0 4px; }
.pill.high { background:var(--redBg); border-color:var(--redLine); color:var(--redInk); } .pill.high .n { background:var(--red); color:#1A0E0C; }
.pill.medium { background:var(--amberBg); border-color:var(--amberLine); color:var(--amberInk); } .pill.medium .n { background:var(--amber); color:#1A1405; }
.pill.low { background:var(--greenBg); border-color:var(--greenLine); color:var(--greenInk); } .pill.low .n { background:var(--green); color:#0B1A11; }
.pill .n.spin { background:transparent; border:2px solid var(--muted); border-top-color:transparent; animation: spin .8s linear infinite; min-width:18px; width:18px; height:18px; margin:2px; }
.strip { display:flex; align-items:center; gap:10px; padding:8px 8px 8px 8px; border-radius:12px 12px 0 0; border:1px solid var(--border); border-bottom:0;
         background:var(--bg); color:var(--ink2); font-size:13.5px; line-height:1.4; box-shadow:0 -6px 18px rgba(0,0,0,.16); animation: in .2s ease both; }
.strip .ic { flex:0 0 28px; height:28px; border-radius:8px; display:inline-flex; align-items:center; justify-content:center; background:var(--redBg); color:var(--red); }
.strip.warn .ic { background:var(--amberBg); color:var(--amber); }
.strip.flag .ic { background:var(--chip); color:var(--muted); }
.strip .msg { flex:1; min-width:0; display:flex; flex-wrap:wrap; align-items:center; gap:4px 6px; }
.strip b { font-weight:600; color:var(--ink); margin-right:2px; }
.strip .tag { display:inline-flex; align-items:center; height:20px; padding:0 7px; border-radius:6px; font-size:12px; font-weight:600;
              background:var(--redBg); color:var(--redInk); border:1px solid var(--redLine); }
.strip.warn .tag { background:var(--amberBg); color:var(--amberInk); border-color:var(--amberLine); }
.strip.flag .tag { background:var(--chip); color:var(--ink2); border-color:var(--border); }
.strip .go { height:30px; padding:0 12px; border-radius:8px; border:0; background:var(--accent); color:var(--onAccent); font-weight:600; font-size:13px; white-space:nowrap; }
.strip .ghost { height:30px; padding:0 10px; border-radius:8px; border:1px solid var(--border); background:transparent; color:var(--ink); font-size:13px; white-space:nowrap; }
.strip .ghost:hover { background:var(--chip); }
.chip { display:inline-flex; align-items:center; gap:6px; height:28px; padding:0 10px; border-radius:999px; border:1px solid var(--border); background:var(--bg);
        color:var(--accent); font-size:12.5px; font-weight:600; box-shadow:0 4px 14px rgba(0,0,0,.2); animation: in .2s ease both; }
.card { width:380px; max-width:calc(100vw - 24px); background:var(--bg); color:var(--ink); border:1px solid var(--border); border-radius:12px;
        box-shadow:0 12px 32px rgba(0,0,0,.45); font-size:14px; line-height:1.5; animation: in .2s ease both; }
.card header { display:flex; align-items:center; gap:8px; padding:10px 12px; border-bottom:1px solid var(--border); font-weight:700; }
.card header span { flex:1; }
.card .x { border:0; background:transparent; color:var(--muted); font-size:18px; line-height:1; padding:2px 6px; border-radius:6px; }
.card .body { padding:12px; display:flex; flex-direction:column; gap:6px; }
.card .lbl { font-size:12.5px; color:var(--muted); margin-top:2px; }
.card .old { color:var(--ink2); text-decoration:line-through; text-decoration-color:var(--muted); max-height:72px; overflow:auto; }
.card .new { padding:8px 10px; background:var(--field); border:1px solid var(--border); border-radius:8px; max-height:180px; overflow:auto; white-space:pre-wrap; }
.card .new.loading { color:var(--muted); }
.card .row { display:flex; gap:8px; margin-top:6px; }
.card .primary { flex:1; height:36px; border-radius:8px; border:0; background:var(--accent); color:var(--onAccent); font-weight:600; }
.card .sec { height:36px; padding:0 12px; border-radius:8px; border:1px solid var(--border); background:transparent; color:var(--ink); }
.card button:disabled { opacity:.5; cursor:default; }
@keyframes in { from { opacity:0; transform: translateY(4px); } to { opacity:1; transform:none; } }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { * { animation:none !important; transition:none !important; } }
`;

const SPARK = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/></svg>';
const LOCK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const WARN = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17v.01"/></svg>';

function veriLEsc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** A shadow-DOM host so page styles can't touch our UI (and ours can't touch the page). */
function veriLHost(id, fixed) {
  let host = document.getElementById(id);
  if (!host) {
    host = document.createElement("div");
    host.id = id;
    host.attachShadow({ mode: "open" }).innerHTML = `<style>${VERIL_CSS}</style><div class="t" data-root></div>`;
  }
  veriLRoot(host).dataset.theme = veriLPageTheme();
  if (fixed) Object.assign(host.style, { position: "fixed", zIndex: "2147483646", left: "0", top: "0", display: "none" });
  return host;
}
/** Light or dark from the chat site's own background (ChatGPT can be dark while the OS is light). */
function veriLPageTheme() {
  for (const el of [document.body, document.documentElement]) {
    const m = el && getComputedStyle(el).backgroundColor.match(/\d+(\.\d+)?/g);
    if (m && (m.length < 4 || Number(m[3]) > 0.5)) {
      const [r, g, b] = m.map(Number);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b > 140 ? "light" : "dark";
    }
  }
  return matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}
const veriLRoot = (host) => host.shadowRoot.querySelector("[data-root]");

// =====================================================================
// Score pill under the latest answer
// =====================================================================
function renderPill(payload) {
  verilLastPill = payload || verilLastPill;
  const p = verilLastPill;
  const host = veriLHost("veril-pill");
  if (!verilSettings.pill || !p || p.status === "idle") {
    host.remove();
    return;
  }
  const anchor = lastAssistantNode && lastAssistantNode.isConnected ? lastAssistantNode : null;
  if (anchor) {
    if (host.parentElement !== anchor.parentElement || host.previousElementSibling !== anchor) anchor.insertAdjacentElement("afterend", host);
    Object.assign(host.style, { position: "", right: "", bottom: "", zIndex: "", display: "block", margin: "10px 0 4px" });
  } else {
    if (!host.isConnected) document.body.appendChild(host);
    Object.assign(host.style, { position: "fixed", right: "20px", bottom: "96px", zIndex: "2147483646", display: "block", margin: "0" });
  }
  let cls = "", num = "", text = "";
  if (p.status === "checking") {
    num = '<span class="n spin" aria-hidden="true"></span>';
    text = "VeriL: checking…";
  } else if (p.status === "error") {
    num = '<span class="n">!</span>';
    text = "VeriL: couldn't check";
  } else {
    cls = p.risk;
    num = `<span class="n">${p.score}</span>`;
    text = p.contradicted
      ? `VeriL: ${p.contradicted} wrong claim${p.contradicted === 1 ? "" : "s"}`
      : !p.claims ? "VeriL: nothing to fact-check"
      : p.unclear ? `VeriL: ${p.unclear} couldn't be verified`
      : "VeriL: looks right";
  }
  veriLRoot(host).innerHTML = `<button type="button" class="pill ${cls}" title="Open the VeriL side panel">${num}${veriLEsc(text)}
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>`;
  veriLRoot(host).querySelector("button").onclick = () => sendMessage({ type: "VERIL_OPEN_PANEL" });
}

// =====================================================================
// Watching the page for finished answers
// =====================================================================
let verilDebounce = null;
let verilStableTimer = null;
let verilLastText = "";
let verilStableSince = Date.now();
let verilLastSig = "";
let verilSentPrompt = ""; // last message the user sent from a prompt box (fallback for finding the question)

function rememberSent(el) {
  const t = readPromptInputValue(el);
  if (t) verilSentPrompt = t;
}

/** Sites add hidden screen-reader labels ("You said") and sometimes render the question twice. */
function cleanPrompt(text) {
  let t = quickCleanText(String(text || "").replace(/^\s*(you said|you asked|user)\s*:?\s*/i, ""));
  const half = Math.floor(t.length / 2);
  for (let cut = half - 2; cut <= half + 2; cut++) {
    const a = t.slice(0, cut).trim();
    const b = t.slice(cut).trim();
    if (a && a === b) return a;
  }
  return t;
}

function publicSnapshot(s) {
  const prompt = cleanPrompt(s.prompt);
  return { prompt, response: s.response, signature: prompt + s.response, platform: s.platform };
}

let verilScanQueuedAt = 0;
const SCAN_MAX_WAIT_MS = 3000; // pages that never stop changing (timers, banners) still get read

function veriLScan() {
  clearTimeout(verilDebounce);
  if (!verilScanQueuedAt) verilScanQueuedAt = Date.now();
  const waited = Date.now() - verilScanQueuedAt;
  verilDebounce = setTimeout(() => {
    verilScanQueuedAt = 0;
    const snap = buildConversationSnapshot();
    if (!snap || snap.empty || snap.source === "fallback-body-tail") return; // never check a whole page dump
    // Site layout changed and the question wasn't found: use the message the user just sent.
    if (!snap.prompt && snap.response && verilSentPrompt) {
      snap.prompt = verilSentPrompt;
      snap.signature = snap.prompt + snap.response;
    }
    const text = quickCleanText(snap.response || "");
    if (text !== verilLastText) {
      verilLastText = text;
      verilStableSince = Date.now();
    }
    // Wait until the answer stops streaming.
    if (text && Date.now() - verilStableSince < STABILIZE_MS) {
      clearTimeout(verilStableTimer);
      verilStableTimer = setTimeout(veriLScan, STABILIZE_MS);
      return;
    }
    if (verilLastPill) renderPill(); // keep the pill attached if the page re-rendered
    if (!snap.prompt || !snap.response || snap.signature === verilLastSig) return;
    verilLastSig = snap.signature;
    sendMessage({ type: "VERIL_SNAPSHOT", snapshot: publicSnapshot(snap) });
  }, waited >= SCAN_MAX_WAIT_MS ? 0 : DEBOUNCE_MS);
}

// =====================================================================
// Typing guard
// =====================================================================
let guardServerPolicies = [];
let guardInput = null;
let guardItems = [];
let guardBlocked = false;
let guardTimer = null;
let guardPreview = "";

let guardBuiltin = BUILTIN_GUARD_RULES; // replaced by the account's adjusted rules (dashboard → Policies → Built in)
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function loadGuardPolicies() {
  const res = await sendMessage({ type: "VERIL_GUARD_POLICIES" });
  guardServerPolicies = res?.ok ? res.policies.map((p) => ({ name: p.name, rules: p.rules, action: p.action })) : [];
  if (res?.ok && Array.isArray(res.builtin)) {
    guardBuiltin = res.builtin
      .filter((g) => g.enabled && g.action !== "flag")
      .map((g) => ({
        name: g.name,
        builtin: true,
        action: g.action,
        rules: [...g.items.filter((i) => i.enabled).map((i) => i.pattern), ...g.extra.map(escapeRe)],
      }));
  }
}
// Each built-in rule is evaluated on its own so every kind of data found is listed (an email AND a card, not just one).
const guardPolicies = () => [
  ...guardBuiltin.flatMap((p) => p.rules.map((r) => ({ name: p.name, rules: [r], action: p.action }))),
  ...guardServerPolicies,
];

/** Widen a number match to the whole run of digits/spaces/dashes around it, so a card is never half-masked. */
function widenDigits(text, matched) {
  if (!/\d/.test(matched)) return matched;
  const at = text.indexOf(matched);
  if (at < 0) return matched;
  let a = at, b = at + matched.length;
  while (a > 0 && /[\d -]/.test(text[a - 1])) a--;
  while (b < text.length && /[\d -]/.test(text[b])) b++;
  return text.slice(a, b).trim();
}

function digitKind(value, piiType) {
  const n = value.replace(/\D/g, "").length;
  if (n >= 13 && n <= 19) return "card";
  return piiType;
}

function selectAllIn(target) {
  document.execCommand("selectAll", false);
  const sel = window.getSelection();
  if (sel && !target.contains(sel.anchorNode)) {
    const range = document.createRange();
    range.selectNodeContents(target);
    sel.removeAllRanges();
    sel.addRange(range);
  }
}

/**
 * Replace everything in the message box. Textareas: native value setter + input event (React sees it).
 * Rich editors (ProseMirror, Lexical, Slate) keep their own state, so we select all and *paste* the text,
 * which every editor handles as "replace the selection"; if that didn't take, fall back to insertText.
 */
async function setInputText(el, text) {
  const target = normalizePromptInputElement(el);
  if (!target) return;
  target.focus();
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), "value")?.set;
    setter ? setter.call(target, text) : (target.value = text);
    target.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const now = () => quickCleanText(readPromptInputValue(target));
  const before = now();
  const want = quickCleanText(text);
  // Editors pick up a new selection on "selectionchange", which fires after the current task: wait for it.
  const attempts = [
    () => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    },
    () => document.execCommand("insertText", false, text),
  ];
  for (const attempt of attempts) {
    selectAllIn(target);
    await sleep(60);
    try {
      attempt();
    } catch {
      /* try the next way */
    }
    await sleep(120);
    if (now() === want) return;
    if (now() !== before) return; // something was applied; never stack a second copy
  }
  target.textContent = text;
  target.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
}

/** Repeatedly mask the strongest match until nothing maskable is left (same masking as the old "Add Mask"). */
// "password: hunter2", "pwd = x", "api key: abc" (typos like "passsword" too): the value after the label is hidden.
const SECRET_VALUE = /\b(pas+w(?:or)?d|pwd|passcode|pin|api[ _-]?key|token|secret|private[ _-]?key)\s*[:=]\s*(\S+(?: \S+)?)/gi;

function maskAllText(text) {
  let out = text.replace(SECRET_VALUE, (m, label) => `${label}: [hidden]`);
  for (let i = 0; i < 12; i++) {
    const hit = evaluateRealtimePolicies(out, guardPolicies()).find((e) => e.detected && e.matchedText);
    if (!hit) break;
    const extracted = extractKeywordSensitiveValue(out, hit.matchedText.toLowerCase());
    const value = widenDigits(out, extracted && extracted.length > 4 ? extracted : hit.matchedText);
    const masked = maskSensitiveValue(value, digitKind(value, hit.piiType)) || genericMask(value);
    if (!value || !masked || masked === value || !out.includes(value)) break;
    out = out.replace(value, masked);
  }
  return out;
}

function guardLabel(e) {
  if (e.piiType && PII_LABEL[e.piiType]) return PII_LABEL[e.piiType];
  const rule = String(e.matchedRule || "").replace(/\\b|\\/g, "");
  return /^[a-z ]+$/i.test(rule) ? rule[0].toUpperCase() + rule.slice(1) : e.name;
}

function evaluateGuard() {
  if (!guardInput || !verilSettings.guard) return clearGuard();
  const text = readPromptInputValue(guardInput);
  if (!text) return clearGuard();
  const evaluation = evaluateRealtimePolicies(text, guardPolicies());
  const seen = new Set();
  guardItems = evaluation
    .filter((e) => e.detected)
    .map((e) => {
      const value = widenDigits(text, e.matchedText || "");
      const kindType = digitKind(value, e.piiType);
      return {
        key: value || e.matchedRule,
        policy: e.name,
        action: e.action,
        kind: guardLabel({ ...e, piiType: kindType }),
        masked: (value && maskSensitiveValue(value, kindType)) || e.maskedValue || "",
        confidence: e.confidence,
        builtin: guardBuiltin.some((b) => b.name === e.name),
      };
    })
    // one row per matched value (a card number also matches the 12-digit pattern)
    .filter((i) => {
      const k = i.key.replace(/\D/g, "").slice(0, 12) || i.key.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  guardBlocked = guardItems.some((i) => i.action === "block");
  guardPreview = guardItems.length ? maskAllText(text) : "";
  renderGuard();
  sendMessage({
    type: "VERIL_GUARD_STATE",
    guard: { items: guardItems, blocked: guardBlocked, preview: guardPreview !== text ? guardPreview : "", platform: detectPromptPlatform() },
  });
}

function clearGuard() {
  const had = guardItems.length;
  guardItems = [];
  guardBlocked = false;
  guardPreview = "";
  renderGuard();
  if (had) sendMessage({ type: "VERIL_GUARD_STATE", guard: null });
}

/** The visible message box around the editor: the outermost ancestor that is still composer-sized. */
function composerBox(el) {
  const input = normalizePromptInputElement(el) || el;
  let box = input;
  const ir = input.getBoundingClientRect();
  for (let e = input.parentElement, i = 0; e && i < 8; e = e.parentElement, i++) {
    const r = e.getBoundingClientRect();
    if (r.height > Math.max(320, ir.height + 220) || r.width > window.innerWidth * 0.98) break;
    if (r.width >= ir.width - 1) box = e;
  }
  return box;
}

function placeAbove(host, el, gap = 0, alignRight = false) {
  const rr = composerBox(el).getBoundingClientRect();
  const left = Math.max(8, rr.left);
  const width = Math.min(rr.width, window.innerWidth - 16);
  host.style.display = "block";
  host.style.width = alignRight ? "auto" : `${Math.max(240, width - 28)}px`;
  const h = host.getBoundingClientRect().height || 40;
  // above the box; if there is no room (box at the very top), go just below it instead
  let top = rr.top - h - gap;
  if (top < 8) top = Math.min(window.innerHeight - h - 8, rr.bottom + gap + 4);
  host.style.top = `${top}px`;
  host.style.left = alignRight ? `${Math.max(8, left + width - host.getBoundingClientRect().width)}px` : `${left + 14}px`;
}

function renderGuard() {
  const host = veriLHost("veril-guard", true);
  if (!guardItems.length || !guardInput) {
    const wasShown = host.style.display !== "none";
    host.style.display = "none";
    if (wasShown) renderHelperChip();
    return;
  }
  if (!host.isConnected) document.documentElement.appendChild(host);
  const tone = guardBlocked ? "" : guardItems.some((i) => i.action === "warn") ? "warn" : "flag";
  const kinds = [...new Set(guardItems.map((i) => i.kind.toLowerCase()))];
  const tags = kinds.slice(0, 3).map((k) => `<span class="tag">${veriLEsc(k)}</span>`).join("") + (kinds.length > 3 ? `<span class="tag">+${kinds.length - 3}</span>` : "");
  const lead = guardBlocked ? "Sending paused" : tone === "warn" ? "Check before sending" : "Noted";
  const canMask = guardPreview && guardPreview !== readPromptInputValue(guardInput);
  veriLRoot(host).innerHTML = `<div class="strip ${tone}" role="alert"><span class="ic">${guardBlocked ? LOCK : WARN}</span>
    <span class="msg"><b>${lead}</b>${tags}</span>
    ${canMask ? '<button type="button" class="go" data-mask>Mask all</button>' : ""}
    <button type="button" class="ghost" data-details>Details</button></div>`;
  veriLRoot(host).querySelector("[data-mask]")?.addEventListener("click", applyMaskAll);
  veriLRoot(host).querySelector("[data-details]").onclick = () => sendMessage({ type: "VERIL_OPEN_PANEL", view: "guard" });
  placeAbove(host, guardInput, 0);
  renderHelperChip(); // keep the helper chip above the strip
}

function applyMaskAll() {
  if (!guardInput) return;
  const text = readPromptInputValue(guardInput);
  const masked = maskAllText(text);
  if (masked !== text) setInputText(guardInput, masked).then(() => setTimeout(evaluateGuard, 50));
  else setTimeout(evaluateGuard, 50);
}

function scheduleGuard(input) {
  guardInput = input;
  clearTimeout(guardTimer);
  guardTimer = setTimeout(evaluateGuard, REALTIME_POLICY_DEBOUNCE_MS);
}

// Block Enter and the send button while a "block" rule matches (Shift+Enter still adds a line).
document.addEventListener(
  "keydown",
  (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    const c = normalizePromptInputElement(e.target);
    if (!c || !isPromptInputElement(c)) return;
    if (!guardBlocked || !verilSettings.guard) return rememberSent(c);
    e.preventDefault();
    e.stopImmediatePropagation();
    renderGuard();
  },
  true,
);
document.addEventListener(
  "click",
  (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t || t.closest("#veril-guard, #veril-helper, #veril-helper-card")) return;
    if (!t.closest("button[type='submit'], [aria-label*='send' i], [aria-label*='submit' i], [data-testid*='send' i]")) return;
    if (!guardBlocked || !verilSettings.guard) {
      if (guardInput) rememberSent(guardInput);
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    renderGuard();
  },
  true,
);

// =====================================================================
// Prompt helper
// =====================================================================
let helperOpen = false;
let helperSource = "";
let helperValue = "";
let helperBusy = false;
let helperHideTimer = null;

function renderHelperChip() {
  const host = veriLHost("veril-helper", true);
  const text = guardInput ? readPromptInputValue(guardInput) : "";
  if (!verilSettings.helper || !guardInput || helperOpen || text.split(/\s+/).filter(Boolean).length < 2) {
    host.style.display = "none";
    return;
  }
  if (!host.isConnected) document.documentElement.appendChild(host);
  veriLRoot(host).innerHTML = `<button type="button" class="chip">${SPARK}Clearer prompt</button>`;
  veriLRoot(host).querySelector("button").onclick = openHelper;
  placeAbove(host, guardInput, guardItems.length ? 52 : 8, true);
}

async function suggest(force = false) {
  const original = readPromptInputValue(guardInput);
  if (!original) return;
  if (!force && original === helperSource && helperValue) return renderHelperCard();
  helperSource = original;
  // While the guard is blocking, a rewrite would only reword the sensitive request: ask to remove it first.
  if (guardBlocked) {
    helperBusy = false;
    helperValue = "";
    return renderHelperCard();
  }
  helperBusy = true;
  renderHelperCard();
  try {
    // Personal data never leaves the browser for a rewrite: the helper sees the masked text.
    const safe = maskAllText(original);
    helperValue = (await rewritePromptWithLLM(safe)) || optimizePromptText(safe) || safe;
  } catch {
    helperValue = optimizePromptText(maskAllText(original)) || original;
  }
  helperBusy = false;
  renderHelperCard();
}

function openHelper() {
  helperOpen = true;
  renderHelperChip();
  suggest();
}

function closeHelper() {
  helperOpen = false;
  veriLHost("veril-helper-card", true).style.display = "none";
  renderHelperChip();
}

function renderHelperCard() {
  const host = veriLHost("veril-helper-card", true);
  if (!helperOpen || !guardInput) {
    host.style.display = "none";
    return;
  }
  if (!host.isConnected) document.documentElement.appendChild(host);
  veriLRoot(host).innerHTML = `<section class="card" aria-label="Prompt helper">
    <header>${SPARK}<span>Clearer prompt</span><button type="button" class="x" aria-label="Close" data-close>×</button></header>
    <div class="body">
      <div class="lbl">Yours</div><div class="old">${veriLEsc(helperSource)}</div>
      ${guardBlocked && !helperBusy ? `<div class="new loading">Mask or remove the personal data and secrets first (use <b>Mask all</b>). VeriL doesn't rewrite them or send them anywhere.</div>` : `
      <div class="lbl">Suggested</div><div class="new ${helperBusy ? "loading" : ""}">${helperBusy ? "Writing a clearer version…" : veriLEsc(helperValue)}</div>
      <div class="row">
        <button type="button" class="primary" data-use ${helperBusy ? "disabled" : ""}>Use this</button>
        <button type="button" class="sec" data-copy ${helperBusy ? "disabled" : ""}>Copy</button>
        <button type="button" class="sec" data-again aria-label="Suggest another" title="Suggest another" ${helperBusy ? "disabled" : ""}>↻</button>
      </div>`}
    </div></section>`;
  const root = veriLRoot(host);
  root.querySelector("[data-close]").onclick = closeHelper;
  const use = root.querySelector("[data-use]");
  if (use) use.onclick = () => {
    setInputText(guardInput, helperValue);
    closeHelper();
  };
  if (root.querySelector("[data-copy]")) root.querySelector("[data-copy]").onclick = async () => {
    try {
      await navigator.clipboard.writeText(helperValue);
      root.querySelector("[data-copy]").textContent = "Copied";
    } catch {
      /* ignore */
    }
  };
  if (root.querySelector("[data-again]")) root.querySelector("[data-again]").onclick = () => suggest(true);
  placeAbove(host, guardInput, guardItems.length ? 52 : 10, true);
}

function repositionAll() {
  if (!guardInput) return;
  if (guardItems.length) renderGuard();
  renderHelperChip();
  if (helperOpen) placeAbove(veriLHost("veril-helper-card", true), guardInput, guardItems.length ? 52 : 10, true);
}

// =====================================================================
// Wiring
// =====================================================================
document.addEventListener(
  "input",
  (e) => {
    const c = normalizePromptInputElement(e.target);
    if (!c || !isPromptInputElement(c)) return;
    guardInput = c;
    scheduleGuard(c);
    renderHelperChip();
    clearTimeout(helperHideTimer);
  },
  true,
);
document.addEventListener(
  "focusin",
  (e) => {
    const c = normalizePromptInputElement(e.target);
    if (c && isPromptInputElement(c)) {
      guardInput = c;
      scheduleGuard(c);
      renderHelperChip();
    }
  },
  true,
);
document.addEventListener(
  "focusout",
  () => {
    clearTimeout(helperHideTimer);
    helperHideTimer = setTimeout(() => {
      const a = document.activeElement;
      if (!helperOpen && !(a && isPromptInputElement(a))) veriLHost("veril-helper", true).style.display = "none";
    }, PROMPT_OPTIMIZER_IDLE_HIDE_MS);
  },
  true,
);
window.addEventListener("scroll", repositionAll, true);
window.addEventListener("resize", repositionAll);

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "VERIL_GET_SNAPSHOT") {
    const snap = buildConversationSnapshot();
    sendResponse(snap && !snap.empty ? publicSnapshot(snap) : null);
    return false;
  }
  if (msg?.type === "VERIL_RESULT") {
    renderPill(msg.payload);
    return false;
  }
  if (msg?.type === "VERIL_MASK_ALL") {
    applyMaskAll();
    sendResponse({ ok: true });
    return false;
  }
  return false;
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes[VERIL_SETTINGS_KEY]) {
    verilSettings = { ...VERIL_DEFAULTS, ...(changes[VERIL_SETTINGS_KEY].newValue || {}) };
    renderPill();
    evaluateGuard();
    renderHelperChip();
  }
});

async function veriLBoot() {
  try {
    const s = await chrome.storage.local.get(VERIL_SETTINGS_KEY);
    verilSettings = { ...VERIL_DEFAULTS, ...(s?.[VERIL_SETTINGS_KEY] || {}) };
  } catch {
    /* defaults */
  }
  loadGuardPolicies();
  // Answers are only read on chat-like pages; the typing guard works everywhere.
  if (!isChatLikePage()) return;
  new MutationObserver(veriLScan).observe(document.body || document.documentElement, { subtree: true, childList: true, characterData: true });
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && veriLScan());
  veriLScan();
}

if (isExtensionContextValid()) {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", veriLBoot, { once: true });
  else veriLBoot();
}

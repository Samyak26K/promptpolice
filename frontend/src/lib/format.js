export const VERDICT_LABEL = { supported: "Correct", contradicted: "Wrong", unclear: "Couldn't verify" };
export const VERDICT_TONE = { supported: "green", contradicted: "red", unclear: "amber" };
/** Label/tone for one claim: recent claims no current source settled say so instead of "Couldn't verify". */
export const claimLabel = (c) => (c.too_recent ? "Too recent to check" : VERDICT_LABEL[c.verdict]);
export const claimTone = (c) => (c.too_recent ? "" : VERDICT_TONE[c.verdict]);
export const RISK_LABEL = { low: "Low risk", medium: "Medium risk", high: "High risk" };
export const SOURCE_LABEL = {
  wikipedia: "Wikipedia",
  google_fact_check: "Google Fact Check",
  news: "News",
  web_search: "Web",
  internal_kb: "Reference",
};
export const FROM_LABEL = { dashboard: "Dashboard", extension: "Browser extension", api: "API" };
export const PLATFORM_LABEL = { chatgpt: "ChatGPT", claude: "Claude", gemini: "Gemini", perplexity: "Perplexity", generic: "Other site" };

export function pct(value, digits = 0) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "–";
  return `${(Number(value) * 100).toFixed(digits)}%`;
}

export function seconds(ms) {
  if (!ms && ms !== 0) return "–";
  return `${(Number(ms) / 1000).toFixed(1)} s`;
}

/** The API sends UTC times; some come without a "Z", which browsers would read as local time. */
export function parseTime(iso) {
  const s = String(iso || "");
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) || !s.includes("T") ? s : `${s}Z`);
}

export function relativeTime(iso) {
  const t = parseTime(iso).getTime();
  if (!t) return "";
  const diff = (Date.now() - t) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
  if (diff < 7 * 86400) return `${Math.floor(diff / 86400)} d ago`;
  return parseTime(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export function fullTime(iso) {
  return parseTime(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function riskOf(score) {
  return score <= 49 ? "high" : score <= 74 ? "medium" : "low";
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One plain sentence that answers "can I trust this answer?" */
export function headline(rel) {
  if (!rel) return "Check complete.";
  const recent = rel.too_recent ? ` ${plural(rel.too_recent, "claim")} too recent to check.` : "";
  return (mainHeadline(rel) + recent).trim();
}

function mainHeadline(rel) {
  const n = rel.claims_checked;
  if (!n) return rel.too_recent ? "" : "No factual claims to check.";
  if (rel.contradicted) {
    if (rel.contradicted === n) return n === 1 ? "The claim is wrong." : `All ${n} claims are wrong.`;
    return `${rel.contradicted} of ${plural(n, "claim")} ${rel.contradicted === 1 ? "is" : "are"} wrong.`;
  }
  if (rel.supported === n) return n === 1 ? "The claim is correct." : `All ${n} claims are correct.`;
  if (rel.supported) return `${rel.supported} of ${plural(n, "claim")} correct, ${rel.unclear} couldn't be verified.`;
  return n === 1 ? "The claim couldn't be verified." : `None of the ${n} claims could be verified.`;
}

export function sentenceCase(text) {
  const s = String(text || "").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

export function hostOf(url) {
  try {
    const u = new URL(url);
    return (u.hostname.replace(/^www\./, "") + decodeURIComponent(u.pathname)).replace(/\/$/, "");
  } catch {
    return url || "";
  }
}

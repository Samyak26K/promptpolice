export const VERDICT_LABEL = {
  supported: "Supported",
  contradicted: "Contradicted",
  unclear: "Unverified",
};

export const RISK_LABEL = { low: "Low risk", medium: "Medium risk", high: "High risk" };

export const BASIS_LABEL = {
  evidence: "From cited evidence",
  model_knowledge: "From the model's general knowledge",
  none: "No usable evidence",
};

export const SOURCE_LABEL = {
  wikipedia: "Wikipedia",
  google_fact_check: "Google Fact Check",
  news: "News",
  web_search: "Web",
};

export function pct(value, digits = 0) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "–";
  return `${(Number(value) * 100).toFixed(digits)}%`;
}

export function seconds(ms) {
  if (!ms && ms !== 0) return "–";
  return `${(Number(ms) / 1000).toFixed(1)} s`;
}

export function relativeTime(iso) {
  const t = new Date(iso).getTime();
  if (!t) return "";
  const diff = (Date.now() - t) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
  if (diff < 7 * 86400) return `${Math.floor(diff / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export function fullTime(iso) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** One plain sentence that answers "can I trust this answer?" */
export function headline(rel) {
  if (!rel) return "Analysis complete";
  const n = rel.claims_checked;
  if (!n) return "No factual claims to check";
  if (rel.contradicted) {
    return rel.contradicted === n
      ? n === 1 ? "The claim is contradicted by evidence" : `All ${n} claims are contradicted`
      : `${rel.contradicted} of ${n} claims contradicted`;
  }
  if (rel.supported === n) return n === 1 ? "The claim is supported" : `All ${n} claims supported`;
  if (rel.supported) return `${rel.supported} of ${n} claims supported, ${rel.unclear} unverified`;
  return n === 1 ? "The claim could not be verified" : `None of the ${n} claims could be verified`;
}

export function sentenceCase(text) {
  const s = String(text || "").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

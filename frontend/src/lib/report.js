import { VERDICT_LABEL, headline } from "./format";

/** Plain-text report for "Copy report". */
export function reportText(result, prompt) {
  const rel = result.reliability;
  const claims = result.detectors.fact_check?.claims || [];
  const lines = [
    `VeriL check: ${Math.round(result.summary.confidence)}/100, ${result.summary.risk_level} risk`,
    headline(rel),
    prompt ? `Question: ${prompt}` : "",
    "",
    ...claims.map((c, i) => `${i + 1}. [${VERDICT_LABEL[c.verdict]}] ${c.claim}${c.quote ? `\n   Evidence: "${c.quote}"` : ""}`),
    "",
    ...(rel?.reasons || []).map((r) => `- ${r}`),
  ];
  return lines.filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n").trim();
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

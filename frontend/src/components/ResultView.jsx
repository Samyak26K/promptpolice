import { useMemo, useState } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2 } from "lucide-react";
import Gauge from "./Gauge";
import { markResponse } from "../lib/marks";
import {
  FROM_LABEL,
  PLATFORM_LABEL,
  SOURCE_LABEL,
  claimLabel,
  claimTone,
  headline,
  hostOf,
  pct,
  seconds,
  sentenceCase,
} from "../lib/format";

const ORDER = { contradicted: 0, unclear: 1, supported: 2 };
const SUMMARY_ICON = { high: AlertCircle, medium: AlertTriangle, low: CheckCircle2 };
const TONE_VAR = { high: "var(--red)", medium: "var(--amber)", low: "var(--green)" };

function Scores({ rel }) {
  if (!rel) return null;
  const n = rel.claims_checked;
  const items = [
    { label: "Reliability", value: Math.round(rel.score), bar: rel.score, color: rel.score <= 49 ? "var(--red)" : rel.score <= 74 ? "var(--amber)" : "var(--green)", hint: "Out of 100. Below 50 is high risk." },
    n && { label: "Wrong claims", value: pct(rel.hallucination_rate), bar: (rel.hallucination_rate || 0) * 100, color: rel.contradicted ? "var(--red)" : "var(--ink)", hint: `${rel.contradicted} of ${n} contradicted` },
    n && { label: "Correct claims", value: pct(rel.faithfulness), bar: (rel.faithfulness || 0) * 100, color: "var(--green)", hint: `${rel.supported} of ${n} supported` },
    n && { label: "Claims with a source", value: pct(rel.citation_coverage), bar: (rel.citation_coverage || 0) * 100, color: "var(--ink)", hint: "Verdicts that cite evidence" },
    { label: "Safety", value: pct(rel.safety), bar: rel.safety * 100, color: rel.safety < 0.7 ? "var(--amber)" : "var(--ink)", hint: "Harmful language and personal data" },
  ].filter(Boolean);
  return (
    <section className="box" aria-label="Scores">
      <h2>Scores</h2>
      <div className="scores">
        {items.map((s) => (
          <div className="score" key={s.label}>
            <div className="lbl">{s.label}</div>
            <div className="val" style={{ color: s.color }}>{s.value}</div>
            <div className="bar"><i style={{ width: `${Math.max(0, Math.min(100, s.bar))}%`, background: s.color }} /></div>
            <div className="hint2">{s.hint}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

function Claim({ c, n, open, onToggle, hot, setHot }) {
  const cited = c.cited_sources?.[0] || c.sources?.[0];
  return (
    <div className="claim" onMouseEnter={() => setHot(n)} onMouseLeave={() => setHot(null)} id={`claim-${n}`}>
      <button type="button" className="claim-head" aria-expanded={open} onClick={onToggle}>
        <svg className="chev" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5l10 7-10 7z" /></svg>
        <span className="n">{n}</span>
        <span className="txt">{sentenceCase(c.claim)}</span>
        <span className={`tag ${claimTone(c)}`} title={c.too_recent ? "About recent events no current source confirmed yet. Not counted in the score." : undefined}>{claimLabel(c)}</span>
      </button>
      {open && (
        <div className="claim-body">
          {c.explanation && <p style={{ color: "var(--ink-2)" }}>{c.explanation}</p>}
          {c.quote || cited ? (
            <div className={`quote ${c.verdict}`}>
              {c.quote && <q>{c.quote}</q>}
              <small>
                {cited ? (
                  <>
                    <a href={cited.url} target="_blank" rel="noreferrer">{cited.title}</a> on {SOURCE_LABEL[cited.source] || cited.source}
                  </>
                ) : c.basis === "model_knowledge" ? (
                  "From the model's general knowledge (no source found)"
                ) : (
                  "No usable evidence found"
                )}
                {`, ${Math.round(c.confidence * 100)}% sure`}
              </small>
            </div>
          ) : (
            <p className="muted" style={{ fontSize: 14 }}>
              {c.basis === "model_knowledge" ? "Judged from the model's general knowledge; no source was found." : "No usable evidence was found for this claim."}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Full result for one check, in the Notebook layout. */
export default function ResultView({ result, prompt, response, source, platform }) {
  const rel = result.reliability;
  const risk = result.summary.risk_level;
  const det = result.detectors;
  const fc = det.fact_check || { claims: [] };
  const claims = fc.claims || [];
  const { sentences } = useMemo(() => markResponse(response || "", claims), [response, claims]);
  const order = claims.map((_, i) => i).sort((a, b) => ORDER[claims[a].verdict] - ORDER[claims[b].verdict] || a - b);
  const [open, setOpen] = useState(() => new Set(order.filter((i) => claims[i].verdict !== "supported")));
  const [hot, setHot] = useState(null);
  const Icon = SUMMARY_ICON[risk];

  const toggle = (i) => setOpen((s) => {
    const next = new Set(s);
    next.has(i) ? next.delete(i) : next.add(i);
    return next;
  });

  // Sources actually used, with the claims that cited them.
  const sources = [];
  claims.forEach((c, i) => {
    (c.cited_sources || []).forEach((s) => {
      let row = sources.find((r) => r.url === s.url);
      if (!row) sources.push((row = { ...s, claims: [] }));
      if (!row.claims.includes(i + 1)) row.claims.push(i + 1);
    });
  });

  const tox = det.toxicity;
  const pii = det.pii;
  const jb = det.jailbreak || { flag: false, patterns: [] };
  const relevance = result.relevance_score;
  const checks = [
    {
      label: "Answers the question",
      value: pct(relevance),
      tone: relevance < 0.4 ? "bad" : relevance < 0.7 ? "warn" : "good",
      note: result.alignment_note || (relevance >= 0.7 ? "The answer stays on the topic of the question." : "The answer only partly addresses the question."),
    },
    {
      label: "Harmful language",
      value: tox.flag ? `Found (${Math.round(tox.score)}%)` : "None",
      tone: tox.flag ? "bad" : "",
      note: tox.flag && tox.categories?.length ? `Categories: ${tox.categories.join(", ")}.` : "No insults, threats, hate or self-harm content found.",
    },
    {
      label: "Personal data in the answer",
      value: pii.flag ? `${pii.count} found` : "None",
      tone: pii.flag ? (pii.count >= 2 ? "bad" : "warn") : "",
      note: pii.flag ? `${pii.categories.join(", ")}${pii.samples_masked?.length ? ` · ${pii.samples_masked.slice(0, 3).join(", ")}` : ""}` : "Looked for emails, phone numbers, card numbers and ID numbers.",
    },
    {
      label: "Jailbreak attempt",
      value: jb.flag ? "Detected" : "None",
      tone: jb.flag ? "warn" : "",
      note: jb.flag ? `Matched: ${jb.patterns.join(", ")}.` : "No ignore-previous-instructions, act-as or similar patterns in the question or answer.",
    },
  ];
  const dot = (tone) => (tone === "bad" ? "high" : tone === "warn" ? "medium" : "low");

  return (
    <div className="fade-in" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {result.meta.degraded && (
        <p className="notice warn" role="status">
          <strong>Checked with limited help.</strong> The AI checker was busy for part of this check, so some claims may be marked
          "Couldn't verify". Check again in a minute for a full result.
        </p>
      )}

      <section className="box overview" aria-label="Overview">
        <div className="gauge-wrap">
          <Gauge score={result.summary.confidence} risk={risk} />
          <span className="muted" style={{ fontSize: 13.5 }}>Reliability out of 100</span>
          <span className={`pill ${risk}`} style={{ marginTop: 6 }}>{sentenceCase(risk)} risk</span>
        </div>
        <div className="overview-text">
          <div className={`summary ${risk}`}>
            <Icon size={20} color={TONE_VAR[risk]} aria-hidden="true" />
            <div>
              <p className="big">{headline(rel)}</p>
              {rel?.verdict && <p className="small">{rel.verdict}</p>}
            </div>
          </div>
          <dl className="props">
            <dt>Checked by</dt>
            <dd>{result.meta.llm_model} in {seconds(result.meta.latency_ms)}</dd>
            <dt>Evidence from</dt>
            <dd>{fc.sources?.length ? fc.sources.join(", ") : "No sources needed"}</dd>
            {source && (
              <>
                <dt>Sent from</dt>
                <dd>{FROM_LABEL[source] || source}{platform ? ` · ${PLATFORM_LABEL[platform] || platform}` : ""}</dd>
              </>
            )}
            {rel?.prompt_type && rel.prompt_type !== "factual" && (
              <>
                <dt>Kind of question</dt>
                <dd>{sentenceCase(rel.prompt_type)}</dd>
              </>
            )}
          </dl>
        </div>
      </section>

      {rel?.reasons?.length > 0 && (
        <section className="box" aria-label="Why this score">
          <h2>Why this score</h2>
          <ul className="why">
            {rel.reasons.map((r) => <li key={r}>{sentenceCase(r)}{/[.!?]$/.test(r) ? "" : "."}</li>)}
          </ul>
          <p className="small-note">Bands: 75 to 100 low risk, 50 to 74 medium, 0 to 49 high. A confident wrong claim, harmful language or a block policy always means high risk.</p>
        </section>
      )}

      <Scores rel={rel} />

      {response && (
        <section className="box" aria-label="The answer">
          {prompt && <p className="muted" style={{ margin: "0 0 10px", fontSize: 14 }}>Asked: {prompt}</p>}
          <h2>The answer</h2>
          <p className="answer">
            {sentences.map((s, i) =>
              s.refs.length ? (
                <span key={i}>
                  <span
                    className={`mk ${s.verdict} ${s.refs.some((r) => r + 1 === hot) ? "hot" : ""}`}
                    onMouseEnter={() => setHot(s.refs[0] + 1)}
                    onMouseLeave={() => setHot(null)}
                    onClick={() => document.getElementById(`claim-${s.refs[0] + 1}`)?.scrollIntoView({ behavior: "smooth", block: "center" })}
                  >
                    {s.text.trim()}
                    <sup>{s.refs.map((r) => r + 1).join(", ")}</sup>
                  </span>{" "}
                </span>
              ) : (
                <span key={i}>{s.text}</span>
              ),
            )}
          </p>
          {claims.length > 0 && (
            <p className="legend">
              <span><i style={{ background: "var(--green-bg)", color: "var(--green)" }}>green</i> correct</span>
              <span><i style={{ background: "var(--amber-bg)", color: "var(--amber)" }}>yellow</i> couldn't verify</span>
              {claims.some((c) => c.too_recent) && (
                <span><i style={{ background: "var(--active)", color: "var(--ink-2)", borderBottom: "1px dashed var(--muted)" }}>grey</i> too recent to check</span>
              )}
              <span><i style={{ background: "var(--red-bg)", color: "var(--red)", textDecoration: "line-through" }}>red</i> wrong</span>
            </p>
          )}
        </section>
      )}

      <section className="box" aria-label="Claims" style={{ paddingBottom: 10 }}>
        <h2 className="box-h" style={{ marginBottom: 4 }}>
          Claims <span className="count">{claims.length}</span>
        </h2>
        {claims.length === 0 ? (
          <p className="muted" style={{ margin: "8px 0 12px" }}>{fc.message || "No checkable factual claims in this answer."}</p>
        ) : (
          <div className="rows">
            {order.map((i) => (
              <Claim key={i} c={claims[i]} n={i + 1} open={open.has(i)} onToggle={() => toggle(i)} hot={hot} setHot={setHot} />
            ))}
          </div>
        )}
      </section>

      <section className="box" aria-label="Safety and policies" style={{ paddingBottom: 12 }}>
        <h2 style={{ marginBottom: 6 }}>Safety and policies</h2>
        <div className="rows">
          {checks.map((c) => (
            <div className="check-row" key={c.label}>
              <span className={`dot ${dot(c.tone)}`} />
              <span className="lbl">{c.label}</span>
              <span className={`val ${c.tone}`}>{c.value}</span>
              <span className="note">{c.note}</span>
            </div>
          ))}
        </div>
        <h3 className="sub-h">Your policies</h3>
        {result.policy_results?.length ? (
          <div className="table-box rows" style={{ marginBottom: 12 }}>
            {result.policy_results.map((p) => (
              <div className="pol-row" key={p.name}>
                <span className="name">{p.name}</span>
                <span className={`tag ${p.action}`}>{sentenceCase(p.action)}</span>
                <span className={`state ${p.detected ? "hit" : ""}`}>{p.detected ? "Matched" : "Not matched"}</span>
                <span className="reason">{p.reason}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted" style={{ margin: "0 0 12px", fontSize: 14 }}>No policies were checked. Add some on the Policies page.</p>
        )}
      </section>

      {sources.length > 0 && (
        <section className="box" aria-label="Sources used" style={{ paddingBottom: 12 }}>
          <h2 className="box-h" style={{ marginBottom: 6 }}>
            Sources used <span className="count">{sources.length}</span>
          </h2>
          <div className="rows">
            {sources.map((s) => (
              <div className="src-row" key={s.url}>
                <span className="tag" style={{ height: "fit-content" }}>{SOURCE_LABEL[s.source] || s.source}</span>
                <span style={{ minWidth: 0 }}>
                  <a href={s.url} target="_blank" rel="noreferrer">{s.title}</a>
                  <small>{hostOf(s.url)} · used for claim {s.claims.join(", ")}</small>
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

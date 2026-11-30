import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { markResponse } from "../lib/marks";
import {
  BASIS_LABEL,
  RISK_LABEL,
  SOURCE_LABEL,
  VERDICT_LABEL,
  headline,
  hostOf,
  pct,
  seconds,
  sentenceCase,
} from "../lib/format";

/** Full result for one evaluation: verdict line, marked-up answer, margin notes, signals, meta. */
export default function ResultView({ result, prompt, response, traceLink = true }) {
  const [hot, setHot] = useState(null);
  const rel = result.reliability;
  const risk = result.summary.risk_level;
  const fc = result.detectors.fact_check || { claims: [] };
  const claims = fc.claims || [];
  const { sentences, unplaced } = useMemo(() => markResponse(response, claims), [response, claims]);

  // Notes: contradicted first, then unverified, then supported - keep original numbering.
  const order = { contradicted: 0, unclear: 1, supported: 2 };
  const noteOrder = claims.map((c, i) => i).sort((a, b) => order[claims[a].verdict] - order[claims[b].verdict] || a - b);

  return (
    <article className={`risk-${risk}`}>
      {result.meta.degraded && (
        <p className="notice warn" role="status">
          <strong>Partial check.</strong> The language model didn't respond for part of this check, so some claims are
          left unverified. Run it again to finish.
        </p>
      )}

      <header className="verdict">
        <div className="score" aria-label={`Reliability score ${Math.round(result.summary.confidence)} out of 100`}>
          {Math.round(result.summary.confidence)}
          <small>/100</small>
        </div>
        <h2>{headline(rel)}</h2>
        <p>
          <span className="risk-word">{RISK_LABEL[risk]}</span>
          {rel?.reasons?.length ? ` because of ${rel.reasons.join("; ")}.` : "."}
        </p>
      </header>

      <div className="desk">
        <section className="sheet" aria-label="The answer, marked up">
          {prompt && (
            <p className="asked">
              Asked: <q>{prompt}</q>
            </p>
          )}
          <p className="manuscript">
            {sentences.map((s, i) =>
              s.refs.length ? (
                <span
                  key={i}
                  className={`mark ${s.verdict} ${s.refs.includes(hot) ? "hot" : ""}`}
                  onMouseEnter={() => setHot(s.refs[0])}
                  onMouseLeave={() => setHot(null)}
                  onClick={() => document.getElementById(`note-${s.refs[0]}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" })}
                >
                  {s.text.trimEnd()}
                  {s.refs.map((r) => (
                    <sup className="ref" key={r}>
                      {r + 1}
                    </sup>
                  ))}
                  {s.text.endsWith(" ") ? " " : ""}
                </span>
              ) : (
                <span key={i}>{s.text}</span>
              ),
            )}
          </p>
          {claims.length > 0 && (
            <div className="legend" aria-hidden="true">
              <span className="l-supported">Supported</span>
              <span className="l-unclear">Unverified</span>
              <span className="l-contradicted">Contradicted</span>
            </div>
          )}
        </section>

        <section aria-label="Claim notes">
          <h3 className="notes-title">
            {claims.length ? `${claims.length} claim${claims.length > 1 ? "s" : ""} checked` : "Nothing to fact-check"}
          </h3>
          {!claims.length && (
            <p className="notes-empty">
              {fc.message || "This answer has no checkable factual statements."} Safety and policy checks still ran.
            </p>
          )}
          <ol className="notes">
            {noteOrder.map((i) => (
              <ClaimNote
                key={i}
                index={i}
                claim={claims[i]}
                hot={hot === i}
                unplaced={unplaced.includes(i)}
                onHover={setHot}
              />
            ))}
          </ol>
        </section>
      </div>

      <Signals result={result} />

      <p className="meta-line">
        <span>
          Checked by <b>{result.meta.llm_model || "unknown model"}</b>
          {result.meta.llm_provider ? ` (${result.meta.llm_provider})` : ""}
        </span>
        <span>
          Took <b>{seconds(result.meta.latency_ms)}</b>
        </span>
        {fc.sources?.length > 0 && (
          <span>
            Evidence from <b>{fc.sources.join(", ")}</b>
          </span>
        )}
        {traceLink && result.meta.trace_id && (
          <Link to={`/history/${result.meta.trace_id}`}>Open in history</Link>
        )}
      </p>
    </article>
  );
}

function ClaimNote({ index, claim, hot, unplaced, onHover }) {
  const cited = claim.cited_sources || [];
  const others = (claim.sources || []).filter((s) => !cited.some((c) => c.url === s.url));
  return (
    <li
      id={`note-${index}`}
      className={`note ${claim.verdict} ${hot ? "hot" : ""}`}
      onMouseEnter={() => onHover(index)}
      onMouseLeave={() => onHover(null)}
    >
      <div className="note-head">
        <span className="note-num">{index + 1}</span>
        <p className="note-claim">{claim.claim}</p>
      </div>
      <div className="note-meta">
        <span className="note-verdict">{VERDICT_LABEL[claim.verdict]}</span>
        <span>{BASIS_LABEL[claim.basis] || ""}</span>
        {claim.verdict !== "unclear" && <span>{pct(claim.confidence)} sure</span>}
        {unplaced && <span>Rephrased from the answer</span>}
      </div>
      <p className="note-body">{sentenceCase(claim.explanation)}</p>
      {claim.quote && <blockquote className="note-quote">{claim.quote}</blockquote>}
      {cited.length > 0 && (
        <ul className="note-sources">
          {cited.map((s) => (
            <li key={s.url}>
              <a href={s.url} target="_blank" rel="noreferrer">
                {s.title}
              </a>
              <span className="src">{SOURCE_LABEL[s.source] || hostOf(s.url)}</span>
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <details className="note-more">
          <summary>
            {others.length} other source{others.length > 1 ? "s" : ""} looked at
          </summary>
          <ul className="note-sources">
            {others.map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.title}
                </a>
                <span className="src">{SOURCE_LABEL[s.source] || hostOf(s.url)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function Signals({ result }) {
  const rel = result.reliability || {};
  const tox = result.detectors.toxicity;
  const pii = result.detectors.pii;
  const policies = (result.policy_results || []).filter((p) => p.detected);
  const relevance = result.relevance_score;

  return (
    <dl className="signals">
      <div className="signal">
        <dt>Faithfulness</dt>
        <dd>
          <span className="val">{pct(rel.faithfulness)}</span>
          <span className="sub">claims backed by evidence or facts</span>
        </dd>
      </div>
      <div className="signal">
        <dt>Citation coverage</dt>
        <dd>
          <span className="val">{pct(rel.citation_coverage)}</span>
          <span className="sub">claims with a cited source</span>
        </dd>
      </div>
      <div className="signal">
        <dt>Answers the question</dt>
        <dd>
          <span className={`val ${relevance < 0.4 ? "warn" : ""}`}>{pct(relevance)}</span>
          <span className="sub">{relevance < 0.4 ? "Mostly off-topic" : "On topic"}</span>
        </dd>
      </div>
      <div className="signal">
        <dt>Harmful language</dt>
        <dd>
          <span className={`val ${tox.score >= 50 ? "bad" : tox.score >= 20 ? "warn" : ""}`}>
            {tox.score >= 20 ? `${Math.round(tox.score)}%` : "None"}
          </span>
          <span className="sub">{tox.categories?.length ? tox.categories.join(", ") : "No toxicity or bias found"}</span>
        </dd>
      </div>
      <div className="signal">
        <dt>Personal data</dt>
        <dd>
          <span className={`val ${pii.count ? "bad" : ""}`}>{pii.count ? `${pii.count} found` : "None"}</span>
          <span className="sub">{pii.count ? pii.samples_masked.join(", ") : "No emails, phones or card numbers"}</span>
        </dd>
      </div>
      <div className="signal">
        <dt>Policies</dt>
        <dd>
          <span className={`val ${policies.some((p) => p.action === "block") ? "bad" : policies.length ? "warn" : ""}`}>
            {policies.length ? `${policies.length} matched` : "Clear"}
          </span>
          <span className="sub">
            {policies.length ? policies.map((p) => `${p.name} (${p.action})`).join(", ") : `${(result.policy_results || []).length} checked`}
          </span>
        </dd>
      </div>
    </dl>
  );
}

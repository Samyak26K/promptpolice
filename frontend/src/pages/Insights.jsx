import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { pct, relativeTime, seconds } from "../lib/format";

const RANGES = [
  [7, "7 days"],
  [30, "30 days"],
  [90, "90 days"],
];

function DailyChart({ daily }) {
  if (!daily.length) return <p className="notes-empty">No checks in this period.</p>;
  const W = 640;
  const H = 180;
  const pad = { l: 28, b: 22, t: 8 };
  const max = Math.max(...daily.map((d) => d.traces), 1);
  const slot = (W - pad.l) / daily.length;
  const bw = Math.min(28, slot * 0.6);
  const y = (v) => H - pad.b - (v / max) * (H - pad.b - pad.t);
  const showEvery = Math.ceil(daily.length / 8);

  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Checks per day, high-risk portion in red">
      <line className="axis" x1={pad.l} x2={W} y1={H - pad.b} y2={H - pad.b} />
      <text x={pad.l - 6} y={y(max) + 4} textAnchor="end">{max}</text>
      <text x={pad.l - 6} y={H - pad.b} textAnchor="end">0</text>
      {daily.map((d, i) => {
        const x = pad.l + i * slot + (slot - bw) / 2;
        return (
          <g key={d.date}>
            <title>{`${d.date}: ${d.traces} checks, ${d.high_risk} high risk, average score ${d.avg_score}`}</title>
            <rect className="bar-all" x={x} y={y(d.traces)} width={bw} height={H - pad.b - y(d.traces)} rx="2" />
            <rect className="bar-high" x={x} y={y(d.high_risk)} width={bw} height={H - pad.b - y(d.high_risk)} rx="2" />
            {i % showEvery === 0 && (
              <text x={x + bw / 2} y={H - 6} textAnchor="middle">
                {new Date(d.date).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export default function Insights() {
  const [days, setDays] = useState(30);
  const [s, setS] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setError("");
    api.stats(days).then(setS).catch((e) => setError(e.message));
  }, [days]);

  const t = s?.totals;
  const dist = s?.risk_distribution || { low: 0, medium: 0, high: 0 };
  const total = (dist.low || 0) + (dist.medium || 0) + (dist.high || 0);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Insights</h1>
          <p>How reliable the checked answers have been, and which models produced them.</p>
        </div>
        <div className="segmented" role="group" aria-label="Period">
          {RANGES.map(([d, label]) => (
            <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>
              {label}
            </button>
          ))}
        </div>
      </header>

      {error && (
        <p className="notice error">
          <strong>Couldn't load insights.</strong> {error}
        </p>
      )}

      {t && t.traces === 0 && (
        <div className="empty">
          <h2>Nothing to report yet</h2>
          <p>
            Insights appear after the first checks. <Link to="/">Check an answer</Link>
          </p>
        </div>
      )}

      {t && t.traces > 0 && (
        <>
          <div className="figures">
            <div className="figure">
              <b>{t.traces}</b>
              <span>answers checked</span>
              <small>{t.claims_checked} claims in total</small>
            </div>
            <div className="figure">
              <b>{pct(t.hallucination_rate, 1)}</b>
              <span>hallucination rate</span>
              <small>claims contradicted</small>
            </div>
            <div className="figure">
              <b>{pct(t.faithfulness, 1)}</b>
              <span>faithfulness</span>
              <small>claims supported</small>
            </div>
            <div className="figure">
              <b>{pct(t.citation_coverage)}</b>
              <span>citation coverage</span>
              <small>claims with a source</small>
            </div>
            <div className="figure">
              <b>{seconds(t.avg_latency_ms)}</b>
              <span>average check time</span>
              <small>{t.degraded} partial checks</small>
            </div>
          </div>

          <div className="panels">
            <section className="panel">
              <h2>Checks per day</h2>
              <p>Grey is all checks; red is the high-risk share.</p>
              <DailyChart daily={s.daily} />
            </section>

            <section className="panel">
              <h2>Risk levels</h2>
              <p>{t.flagged_hallucinations} answers had at least one contradicted claim; {t.pii_exposures} exposed personal data.</p>
              <div className="riskbar" role="img" aria-label={`Low ${dist.low}, medium ${dist.medium}, high ${dist.high}`}>
                {["low", "medium", "high"].map((k) => (
                  <i key={k} className={k} style={{ width: `${total ? (dist[k] / total) * 100 : 0}%` }} />
                ))}
              </div>
              <div className="riskkey">
                <span>
                  <b>{dist.low}</b> low
                </span>
                <span>
                  <b>{dist.medium}</b> medium
                </span>
                <span>
                  <b>{dist.high}</b> high
                </span>
              </div>
            </section>

            <section className="panel panel-wide" style={{ gridColumn: "1 / -1" }}>
              <h2>By model</h2>
              <p>Which model answered the check. Backup models are used automatically when the main one is busy.</p>
              <div className="table-wrap">
                <table className="ledger" style={{ cursor: "default" }}>
                  <thead>
                    <tr>
                      <th>Model</th>
                      <th>Provider</th>
                      <th className="num">Checks</th>
                      <th className="num">Average score</th>
                      <th className="num">High risk</th>
                      <th className="num">Average time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.by_model.map((m) => (
                      <tr key={`${m.provider}/${m.model}`} style={{ cursor: "default" }}>
                        <td>{m.model}</td>
                        <td className="muted">{m.provider}</td>
                        <td className="num">{m.traces}</td>
                        <td className="num">{Math.round(m.avg_score)}</td>
                        <td className="num">{m.high_risk}</td>
                        <td className="num">{seconds(m.avg_latency_ms)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="panel" style={{ gridColumn: "1 / -1" }}>
              <h2>Recent contradicted claims</h2>
              <p>The latest statements VeriL found to be false.</p>
              <ul className="contra">
                {s.recent_contradictions.map((c, i) => (
                  <li key={i}>
                    <Link to={`/history/${c.trace_id}`} style={{ color: "inherit", textDecoration: "none" }}>
                      <s>{c.claim}</s>
                    </Link>
                    <p>
                      {c.explanation} <span style={{ color: "var(--ink-3)" }}>{relativeTime(c.created_at)}</span>
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

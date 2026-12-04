import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { pct, relativeTime, seconds } from "../lib/format";

const RANGES = [[7, "7 days"], [30, "30 days"], [90, "90 days"]];

function DailyChart({ daily }) {
  if (!daily.length) return <p className="muted">No checks in this period.</p>;
  const W = 640, H = 190, pad = { l: 28, b: 22, t: 8 };
  const max = Math.max(...daily.map((d) => d.traces), 1);
  const slot = (W - pad.l) / daily.length;
  const bw = Math.min(28, slot * 0.6);
  const y = (v) => H - pad.b - (v / max) * (H - pad.b - pad.t);
  const every = Math.ceil(daily.length / 8);
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Checks per day; the high-risk part is red">
      <line className="axis" x1={pad.l} x2={W} y1={H - pad.b} y2={H - pad.b} />
      <text x={pad.l - 6} y={y(max) + 4} textAnchor="end">{max}</text>
      <text x={pad.l - 6} y={H - pad.b} textAnchor="end">0</text>
      {daily.map((d, i) => {
        const x = pad.l + i * slot + (slot - bw) / 2;
        return (
          <g key={d.date}>
            <title>{`${d.date}: ${d.traces} checks, ${d.high_risk} high risk, average score ${d.avg_score}`}</title>
            <rect className="bar-all" x={x} y={y(d.traces)} width={bw} height={H - pad.b - y(d.traces)} rx="2" style={{ animationDelay: `${i * 20}ms` }} />
            <rect className="bar-high" x={x} y={y(d.high_risk)} width={bw} height={H - pad.b - y(d.high_risk)} rx="2" style={{ animationDelay: `${i * 20}ms` }} />
            {i % every === 0 && (
              <text x={x + bw / 2} y={H - 6} textAnchor="middle">{new Date(d.date).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</text>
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
  const src = s?.by_source || {};

  return (
    <>
      <div className="crumbs"><span className="here">Insights</span></div>
      <div className="page wide">
        <div className="page-head">
          <div>
            <h1 className="title">Insights</h1>
            <p className="lede">How reliable the answers you checked have been, and what VeriL caught.</p>
          </div>
          <div className="seg" role="group" aria-label="Period">
            {RANGES.map(([d, label]) => (
              <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{label}</button>
            ))}
          </div>
        </div>

        {error && <p className="notice error"><strong>Couldn't load insights.</strong> {error}</p>}
        {!s && !error && <div className="skeleton" style={{ height: 360 }} aria-hidden="true" />}

        {t && t.traces === 0 && (
          <div className="box empty">
            <h2>Nothing to show yet</h2>
            <p>Insights appear after your first checks. <Link to="/">Check an answer</Link></p>
          </div>
        )}

        {t && t.traces > 0 && (
          <div className="fade-in" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            <section className="box" aria-label="Summary">
              <h2>Summary</h2>
              <div className="figures">
                <div className="figure"><b>{t.traces}</b><span>answers checked</span><small>{t.claims_checked} claims in total</small></div>
                <div className="figure"><b>{t.avg_score != null ? Math.round(t.avg_score) : "–"}</b><span>average reliability</span><small>out of 100</small></div>
                <div className="figure"><b style={{ color: "var(--red)" }}>{pct(t.hallucination_rate, 1)}</b><span>wrong claims</span><small>{t.flagged_hallucinations} answers had one</small></div>
                <div className="figure"><b>{pct(t.citation_coverage)}</b><span>claims with a source</span><small>verdicts citing evidence</small></div>
                <div className="figure"><b>{seconds(t.avg_latency_ms)}</b><span>average check time</span><small>{t.degraded} with limited help</small></div>
              </div>
            </section>

            <div className="two">
              <section className="box">
                <h2>Checks per day</h2>
                <p className="box-sub">Grey is all checks; red is the high-risk part.</p>
                <DailyChart daily={s.daily} />
              </section>
              <section className="box">
                <h2>Risk levels</h2>
                <p className="box-sub">{t.pii_exposures} answers contained personal data.</p>
                <div className="riskbar" role="img" aria-label={`Low ${dist.low}, medium ${dist.medium}, high ${dist.high}`}>
                  {["low", "medium", "high"].map((k) => <i key={k} className={k} style={{ width: `${total ? (dist[k] / total) * 100 : 0}%` }} />)}
                </div>
                <div className="riskkey">
                  <span><b>{dist.low}</b> low</span><span><b>{dist.medium}</b> medium</span><span><b>{dist.high}</b> high</span>
                </div>
                <h3 className="sub-h" style={{ marginTop: 22 }}>Where checks came from</h3>
                <div className="riskkey" style={{ marginTop: 0 }}>
                  <span><b>{src.extension || 0}</b> extension</span><span><b>{src.dashboard || 0}</b> dashboard</span><span><b>{src.api || 0}</b> API</span>
                </div>
              </section>
            </div>

            <section className="box">
              <h2>Recently caught</h2>
              <p className="box-sub">The latest statements VeriL found to be wrong.</p>
              {s.recent_contradictions.length === 0 ? (
                <p className="muted">Nothing wrong caught in this period.</p>
              ) : (
                <ul className="contra">
                  {s.recent_contradictions.map((c, i) => (
                    <li key={i}>
                      <Link to={`/history/${c.trace_id}`}>{c.claim}</Link>
                      <p>{c.explanation} <span>· {relativeTime(c.created_at)}</span></p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="box table-scroll">
              <h2>By model</h2>
              <p className="box-sub">Which AI model did the checking. Backup models step in automatically when the main one is busy.</p>
              <table className="ledger">
                <thead>
                  <tr><th>Model</th><th className="hide-sm">Provider</th><th className="num">Checks</th><th className="num">Avg score</th><th className="num">High risk</th><th className="num">Avg time</th></tr>
                </thead>
                <tbody>
                  {s.by_model.map((m) => (
                    <tr key={`${m.provider}/${m.model}`} style={{ cursor: "default" }}>
                      <td>{m.model}</td><td className="muted hide-sm">{m.provider}</td><td className="num">{m.traces}</td>
                      <td className="num">{Math.round(m.avg_score)}</td><td className="num">{m.high_risk}</td><td className="num">{seconds(m.avg_latency_ms)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        )}
      </div>
    </>
  );
}

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { admin } from "../../api/client";
import { PLATFORM_LABEL, pct, seconds } from "../../lib/format";

const RANGES = [[7, "7 days"], [30, "30 days"], [90, "90 days"]];

function Bars({ daily }) {
  const W = 640, H = 170, pad = 24;
  const max = Math.max(1, ...daily.map((d) => d.checks));
  const slot = (W - pad) / daily.length;
  const bw = Math.min(26, slot * 0.6);
  const y = (v) => H - 20 - (v / max) * (H - 30);
  const every = Math.ceil(daily.length / 8);
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Checks per day across all users">
      <line className="axis" x1={pad} x2={W} y1={H - 20} y2={H - 20} />
      <text x={pad - 6} y={y(max) + 4} textAnchor="end">{max}</text>
      {daily.map((d, i) => {
        const x = pad + i * slot + (slot - bw) / 2;
        return (
          <g key={d.date}>
            <title>{`${d.date}: ${d.checks} checks, ${d.high_risk} high risk`}</title>
            <rect className="bar-all" x={x} y={y(d.checks)} width={bw} height={H - 20 - y(d.checks)} rx="2" />
            <rect className="bar-high" x={x} y={y(d.high_risk)} width={bw} height={H - 20 - y(d.high_risk)} rx="2" />
            {i % every === 0 && <text x={x + bw / 2} y={H - 5} textAnchor="middle">{new Date(d.date).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</text>}
          </g>
        );
      })}
    </svg>
  );
}

function Split({ data, label = (k) => k }) {
  const entries = Object.entries(data || {});
  const total = entries.reduce((a, [, v]) => a + v, 0);
  if (!total) return <p className="muted">Nothing yet.</p>;
  return (
    <div className="rows">
      {entries.map(([k, v]) => (
        <div key={k} className="set-row" style={{ padding: "8px 0" }}>
          <span>{label(k)}</span>
          <span className="muted">{v} · {Math.round((v / total) * 100)}%</span>
        </div>
      ))}
    </div>
  );
}

export default function AdminOverview() {
  const [days, setDays] = useState(7);
  const [o, setO] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setError("");
    admin.overview(days).then(setO).catch((e) => setError(e.message));
  }, [days]);

  const u = o?.users;
  const c = o?.checks;
  return (
    <div className="page wide">
      <div className="page-head">
        <div>
          <h1 className="title">Overview</h1>
          <p className="lede">Everyone using VeriL: accounts, checks and how the checker is doing.</p>
        </div>
        <div className="seg" role="group" aria-label="Period">
          {RANGES.map(([d, l]) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{l}</button>)}
        </div>
      </div>
      {error && <p className="notice error">{error}</p>}
      {!o && !error && <div className="skeleton" style={{ height: 320 }} />}
      {o && (
        <div className="fade-in" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <section className="box">
            <h2>Accounts</h2>
            <div className="figures">
              <Link to="/admin/users" className="figure" style={{ color: "inherit", textDecoration: "none" }}><b>{u.total}</b><span>users</span><small>{u.registered} with an account · {u.guests} guests</small></Link>
              <div className="figure"><b>{u[`active_${days}d`]}</b><span>active</span><small>used VeriL in the last {days} days</small></div>
              <div className="figure"><b>{u[`new_${days}d`]}</b><span>new</span><small>joined in the last {days} days</small></div>
              <Link to="/admin/users?status=suspended" className="figure" style={{ color: "inherit", textDecoration: "none" }}><b style={{ color: u.suspended ? "var(--red)" : undefined }}>{u.suspended}</b><span>suspended</span><small>{u.admins} admins</small></Link>
            </div>
          </section>

          <section className="box">
            <h2>Checks</h2>
            <div className="figures">
              <div className="figure"><b>{c.today}</b><span>today</span><small>{c.period} in {days} days</small></div>
              <div className="figure"><b>{c.avg_score ?? "–"}</b><span>average reliability</span><small>out of 100</small></div>
              <div className="figure"><b style={{ color: "var(--red)" }}>{pct(c.high_risk_share)}</b><span>high risk</span><small>{o.risk.high} answers</small></div>
              <div className="figure"><b>{seconds(c.avg_latency_ms)}</b><span>average check time</span><small>{pct(c.degraded_share)} with limited help</small></div>
            </div>
            <h3 className="sub-h" style={{ marginTop: 18 }}>Checks per day (red: high risk)</h3>
            <Bars daily={o.daily} />
          </section>

          <div className="two">
            <section className="box"><h2>Where checks come from</h2><Split data={o.by_source} label={(k) => ({ extension: "Browser extension", dashboard: "Dashboard", api: "API" })[k] || k} /></section>
            <section className="box"><h2>AI sites checked</h2><Split data={o.by_platform} label={(k) => PLATFORM_LABEL[k] || k} /></section>
          </div>
          <section className="box">
            <h2>Which AI did the checking</h2>
            <p className="box-sub">The main provider, and how often the backup had to step in.</p>
            <Split data={o.by_provider} />
          </section>
        </div>
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { api } from "../api/client";
import { RISK_LABEL, relativeTime, seconds, fullTime } from "../lib/format";

const PAGE = 25;
const RISKS = [
  ["", "All"],
  ["high", "High"],
  ["medium", "Medium"],
  ["low", "Low"],
];

export function Tally({ item }) {
  if (!item.claims_checked) return <span className="muted">–</span>;
  const marks = [
    ...Array(item.contradicted || 0).fill("contradicted"),
    ...Array(item.unclear || 0).fill("unclear"),
    ...Array(item.supported || 0).fill("supported"),
  ];
  return (
    <span
      className="tally"
      aria-label={`${item.claims_checked} claims: ${item.supported} supported, ${item.contradicted} contradicted, ${item.unclear} unverified`}
      title={`${item.supported} supported, ${item.contradicted} contradicted, ${item.unclear} unverified`}
    >
      {marks.map((m, i) => (
        <i key={i} className={m} />
      ))}
    </span>
  );
}

export default function History() {
  const navigate = useNavigate();
  const [risk, setRisk] = useState("");
  const [flagged, setFlagged] = useState(false);
  const [source, setSource] = useState("");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [data, setData] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const id = setTimeout(() => setQuery(q.trim()), 300);
    return () => clearTimeout(id);
  }, [q]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    api
      .traces({ limit: PAGE, offset: 0, risk, flagged, source, q: query })
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [risk, flagged, source, query]);

  async function loadMore() {
    const d = await api.traces({ limit: PAGE, offset: data.items.length, risk, flagged, source, q: query });
    setData((prev) => ({ ...d, items: [...prev.items, ...d.items] }));
  }

  const filtered = risk || flagged || source || query;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>History</h1>
          <p>Every answer checked from the dashboard, the browser extension or the API. Personal data is masked before saving.</p>
        </div>
      </header>

      <div className="toolbar">
        <div className="segmented" role="group" aria-label="Risk level">
          {RISKS.map(([value, label]) => (
            <button key={label} type="button" aria-pressed={risk === value} onClick={() => setRisk(value)}>
              {label}
            </button>
          ))}
        </div>
        <label className="check">
          <input type="checkbox" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} />
          Only answers with a contradicted claim
        </label>
        <select className="select" style={{ width: "auto", height: 34, padding: "0 10px" }} value={source} onChange={(e) => setSource(e.target.value)} aria-label="Source">
          <option value="">All sources</option>
          <option value="dashboard">Dashboard</option>
          <option value="extension">Extension</option>
          <option value="api">API</option>
        </select>
        <div className="search">
          <Search aria-hidden="true" />
          <input className="input" type="search" placeholder="Search questions and answers" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        </div>
      </div>

      {error && (
        <p className="notice error" role="alert">
          <strong>Couldn't load history.</strong> {error}
        </p>
      )}

      {!error && !loading && data.items.length === 0 ? (
        <div className="empty">
          <h2>{filtered ? "No checks match these filters" : "No checks yet"}</h2>
          <p>{filtered ? "Clear a filter to see more." : <>Check an answer and it will appear here. <Link to="/">Check an answer</Link></>}</p>
        </div>
      ) : (
        <>
          <div className="table-wrap">
            <table className="ledger">
              <thead>
                <tr>
                  <th>Question and answer</th>
                  <th>Claims</th>
                  <th className="num">Score</th>
                  <th>Risk</th>
                  <th className="hide-sm">Model</th>
                  <th className="num hide-sm">Time</th>
                  <th className="num">When</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((t) => (
                  <tr key={t.id} onClick={() => navigate(`/history/${t.id}`)}>
                    <td className="excerpt">
                      <Link to={`/history/${t.id}`} onClick={(e) => e.stopPropagation()} style={{ color: "inherit", textDecoration: "none" }}>
                        {t.prompt}
                      </Link>
                      <span>{t.response}</span>
                    </td>
                    <td>
                      <Tally item={t} />
                    </td>
                    <td className="num">{Math.round(t.score)}</td>
                    <td className={`risk-${t.risk_level}`}>
                      <span className="risk-tag">{RISK_LABEL[t.risk_level].replace(" risk", "")}</span>
                    </td>
                    <td className="muted hide-sm">{t.llm_model}</td>
                    <td className="num muted hide-sm">{seconds(t.latency_ms)}</td>
                    <td className="num muted" title={fullTime(t.created_at)}>
                      {relativeTime(t.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="compose-actions" style={{ marginTop: 16 }}>
            <span className="muted" style={{ color: "var(--ink-3)", fontSize: 13 }}>
              Showing {data.items.length} of {data.total}
            </span>
            {data.items.length < data.total && (
              <button className="btn sm" type="button" onClick={loadMore}>
                Show more
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import { confirm } from "../lib/dialog";
import { Link, useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { api } from "../api/client";
import { FROM_LABEL, PLATFORM_LABEL, fullTime, relativeTime } from "../lib/format";
import { toast } from "../lib/toast";
import Pagination, { useClampPage, usePaging, useResetPage } from "../components/Pagination";

const RISKS = [["", "All"], ["high", "High"], ["medium", "Medium"], ["low", "Low"]];

export function Tally({ item }) {
  if (!item.claims_checked) return <span className="muted">–</span>;
  const marks = [
    ...Array(item.contradicted || 0).fill("contradicted"),
    ...Array(item.unclear || 0).fill("unclear"),
    ...Array(item.supported || 0).fill("supported"),
  ];
  return (
    <span className="tally" title={`${item.supported} correct, ${item.contradicted} wrong, ${item.unclear} couldn't verify`}
      aria-label={`${item.claims_checked} claims: ${item.supported} correct, ${item.contradicted} wrong, ${item.unclear} couldn't verify`}>
      {marks.map((m, i) => <i key={i} className={m} />)}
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
  const [reload, setReload] = useState(0);
  const paging = usePaging("history");
  useResetPage(paging.setPage, [risk, flagged, source, query]);
  useClampPage(data, paging);

  useEffect(() => {
    const id = setTimeout(() => setQuery(q.trim()), 300);
    return () => clearTimeout(id);
  }, [q]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    api
      .traces({ limit: paging.size, offset: paging.offset, risk, flagged, source, q: query })
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [risk, flagged, source, query, reload, paging.size, paging.offset]);

  async function clearAll() {
    if (!(await confirm({ title: "Clear history?", message: "Every check in your history will be deleted. Your policies stay. This can't be undone.", confirmLabel: "Clear history", danger: true }))) return;
    await api.clearTraces();
    window.dispatchEvent(new Event("veril:traces-changed"));
    toast("History cleared");
    setReload((n) => n + 1);
  }

  const filtered = risk || flagged || source || query;

  return (
    <>
      <div className="crumbs"><span className="here">History</span></div>
      <div className="page wide">
        <div className="page-head">
          <div>
            <h1 className="title">History</h1>
            <p className="lede">Every answer checked from the dashboard, the browser extension or the API. Personal data is masked before saving.</p>
          </div>
          {data.total > 0 && !filtered && (
            <button className="btn danger" type="button" onClick={clearAll}>Clear history</button>
          )}
        </div>

        <section className="box filters" aria-label="Filters">
          <label className="search">
            <Search aria-hidden="true" />
            <input type="search" placeholder="Search questions and answers" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search history" />
          </label>
          <div className="seg" role="group" aria-label="Risk level">
            {RISKS.map(([value, label]) => (
              <button key={label} type="button" aria-pressed={risk === value} onClick={() => setRisk(value)}>{label}</button>
            ))}
          </div>
          <select className="select" value={source} onChange={(e) => setSource(e.target.value)} aria-label="Where it was checked">
            <option value="">All sources</option>
            <option value="dashboard">Dashboard</option>
            <option value="extension">Extension</option>
            <option value="api">API</option>
          </select>
          <label className="check">
            <input type="checkbox" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} />
            Only answers with a wrong claim
          </label>
        </section>

        {error && <p className="notice error" role="alert"><strong>Couldn't load history.</strong> {error}</p>}

        {loading && !data.items.length ? (
          <div className="skeleton" style={{ height: 280 }} aria-hidden="true" />
        ) : !error && data.items.length === 0 ? (
          <div className="box empty">
            <h2>{filtered ? "No checks match these filters" : "No checks yet"}</h2>
            <p>{filtered ? "Clear a filter to see more." : <>Checks from here and from the extension appear here. <Link to="/">Check an answer</Link></>}</p>
          </div>
        ) : (
          <>
            <section className="box table-scroll" style={{ padding: 0 }}>
              <table className="ledger">
                <thead>
                  <tr>
                    <th>Question and answer</th>
                    <th>Claims</th>
                    <th className="num">Score</th>
                    <th className="hide-sm">From</th>
                    <th className="hide-sm">Model</th>
                    <th className="num">When</th>
                  </tr>
                </thead>
                <tbody className="fade-in">
                  {data.items.map((t) => (
                    <tr key={t.id} onClick={() => navigate(`/history/${t.id}`)}>
                      <td style={{ maxWidth: 420 }}>
                        <Link className="q" to={`/history/${t.id}`} onClick={(e) => e.stopPropagation()}>{t.prompt}</Link>
                        <span className="a">{t.response}</span>
                      </td>
                      <td><Tally item={t} /></td>
                      <td className="num"><span className={`score-chip ${t.risk_level}`}>{Math.round(t.score)}</span></td>
                      <td className="muted hide-sm">{t.platform ? PLATFORM_LABEL[t.platform] || t.platform : FROM_LABEL[t.source] || t.source}</td>
                      <td className="muted hide-sm">{t.llm_model}</td>
                      <td className="num muted" title={fullTime(t.created_at)}>{relativeTime(t.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <Pagination total={data.total} page={paging.page} size={paging.size} onPage={paging.setPage} onSize={paging.setSize} label="checks" />
          </>
        )}
      </div>
    </>
  );
}

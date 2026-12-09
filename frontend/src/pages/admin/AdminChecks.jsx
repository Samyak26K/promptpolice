import { useEffect, useState } from "react";
import QuestionTitle from "../../components/QuestionTitle";
import { confirm } from "../../lib/dialog";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Search, Trash2 } from "lucide-react";
import { admin } from "../../api/client";
import ResultView from "../../components/ResultView";
import { FROM_LABEL, PLATFORM_LABEL, fullTime, relativeTime } from "../../lib/format";
import { toast } from "../../lib/toast";
import Pagination, { useClampPage, usePaging, useResetPage } from "../../components/Pagination";

const RISKS = [["", "All"], ["high", "High"], ["medium", "Medium"], ["low", "Low"]];

export function AdminChecks() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const risk = params.get("risk") || "";
  const platform = params.get("platform") || "";
  const userId = params.get("user_id") || "";
  const paging = usePaging("admin-checks");
  useResetPage(paging.setPage, [query]);
  useClampPage(data, paging);

  const set = (k, v) => {
    const next = new URLSearchParams(params);
    v ? next.set(k, v) : next.delete(k);
    next.delete("page");
    setParams(next, { replace: true });
  };

  useEffect(() => {
    const id = setTimeout(() => setQuery(q.trim()), 300);
    return () => clearTimeout(id);
  }, [q]);

  useEffect(() => {
    setError("");
    admin.checks({ q: query, risk, platform, user_id: userId, limit: paging.size, offset: paging.offset }).then(setData).catch((e) => setError(e.message));
  }, [query, risk, platform, userId, paging.size, paging.offset]);

  return (
    <div className="page wide">
      <div>
        <h1 className="title">All checks</h1>
        <p className="lede">Every check from every user, newest first. Personal data was masked before saving. Use this to review wrong verdicts and support requests.</p>
      </div>
      <section className="box filters">
        <label className="search">
          <Search aria-hidden="true" />
          <input type="search" placeholder="Search questions and answers" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search checks" />
        </label>
        <div className="seg" role="group" aria-label="Risk">
          {RISKS.map(([v, l]) => <button key={l} type="button" aria-pressed={risk === v} onClick={() => set("risk", v)}>{l}</button>)}
        </div>
        <select className="select" value={platform} onChange={(e) => set("platform", e.target.value)} aria-label="AI site">
          <option value="">All sites</option>
          {Object.entries(PLATFORM_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        {userId && <button className="btn" type="button" onClick={() => set("user_id", "")}>One user only ×</button>}
      </section>
      {error && <p className="notice error">{error}</p>}
      {!data && !error && <div className="skeleton" style={{ height: 260 }} />}
      {data && (data.items.length === 0 ? (
        <div className="box empty"><h2>No checks match</h2><p>Clear a filter to see more.</p></div>
      ) : (
        <>
          <section className="box table-scroll" style={{ padding: 0 }}>
            <table className="ledger">
              <thead><tr><th>Question and answer</th><th className="num">Score</th><th className="hide-sm">User</th><th className="hide-sm">From</th><th className="num">When</th></tr></thead>
              <tbody className="fade-in">
                {data.items.map((t) => (
                  <tr key={t.id} onClick={() => navigate(`/admin/checks/${t.id}`)}>
                    <td style={{ maxWidth: 420 }}><span className="q">{t.prompt}</span><span className="a">{t.response}</span></td>
                    <td className="num"><span className={`score-chip ${t.risk_level}`}>{Math.round(t.score)}</span></td>
                    <td className="hide-sm"><Link to={`/admin/users/${t.user_id}`} onClick={(e) => e.stopPropagation()} className="muted">{t.user_name || t.user_email || (t.user_id ? `Guest ${t.user_id.slice(0, 8)}` : "No owner")}</Link></td>
                    <td className="muted hide-sm">{t.platform ? PLATFORM_LABEL[t.platform] || t.platform : FROM_LABEL[t.source]}</td>
                    <td className="num muted" title={fullTime(t.created_at)}>{relativeTime(t.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <Pagination total={data.total} page={paging.page} size={paging.size} onPage={paging.setPage} onSize={paging.setSize} label="checks" />
        </>
      ))}
    </div>
  );
}

export function AdminCheck() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [t, setT] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    admin.check(id).then(setT).catch((e) => setError(e.message));
  }, [id]);

  if (error) return <div className="page"><div className="box empty"><h2>Check not found</h2><p>{error}</p></div></div>;
  if (!t) return <div className="page"><div className="skeleton" style={{ height: 320 }} /></div>;
  return (
    <div className="page">
      <div className="page-head">
        <p style={{ margin: 0 }}><Link to="/admin/checks" className="muted" style={{ textDecoration: "none" }}>← All checks</Link>
          {t.user_id && <> · <Link to={`/admin/users/${t.user_id}`}>Open this user</Link></>}</p>
        <button className="btn danger" type="button" onClick={async () => {
          if (!(await confirm({ title: "Delete this check?", message: "The user will no longer see it. This is recorded in the audit log.", confirmLabel: "Delete", danger: true }))) return;
          await admin.deleteCheck(id);
          toast("Check deleted");
          navigate("/admin/checks");
        }}><Trash2 aria-hidden="true" /> Delete</button>
      </div>
      <QuestionTitle>{t.prompt}</QuestionTitle>
      <ResultView result={t.result} response={t.response} source={t.source} platform={t.platform} />
    </div>
  );
}

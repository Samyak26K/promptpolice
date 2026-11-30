import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Trash2 } from "lucide-react";
import { api } from "../api/client";
import ResultView from "../components/ResultView";
import { fullTime } from "../lib/format";

const SOURCE = { dashboard: "the dashboard", extension: "the browser extension", api: "the API" };

export default function TraceDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [trace, setTrace] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.trace(id).then(setTrace).catch((e) => setError(e.status === 404 ? "This check was deleted or never existed." : e.message));
  }, [id]);

  async function remove() {
    if (!window.confirm("Delete this check from history? This can't be undone.")) return;
    await api.deleteTrace(id);
    navigate("/history");
  }

  return (
    <div className="page">
      <p style={{ margin: "0 0 18px" }}>
        <Link to="/history" className="btn ghost sm" style={{ marginLeft: -10 }}>
          <ArrowLeft aria-hidden="true" /> History
        </Link>
      </p>
      {error && <p className="notice error">{error}</p>}
      {trace && (
        <>
          <header className="page-head">
            <div>
              <h1>Check from {fullTime(trace.created_at)}</h1>
              <p>
                Sent from {SOURCE[trace.source] || trace.source}
                {trace.platform ? ` on ${trace.platform}` : ""}. Personal data in the text below was masked when it was saved.
              </p>
            </div>
            <button className="btn danger sm" type="button" onClick={remove}>
              <Trash2 aria-hidden="true" /> Delete
            </button>
          </header>
          <ResultView result={trace.result} prompt={trace.prompt} response={trace.response} traceLink={false} />
          <p className="meta-line">
            <span>
              Request <b>{trace.request_id}</b>
            </span>
          </p>
        </>
      )}
    </div>
  );
}

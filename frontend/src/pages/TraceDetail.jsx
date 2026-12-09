import { useEffect, useState } from "react";
import QuestionTitle from "../components/QuestionTitle";
import { confirm } from "../lib/dialog";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Trash2 } from "lucide-react";
import { api } from "../api/client";
import ResultView from "../components/ResultView";
import { fullTime, relativeTime } from "../lib/format";
import { copyText, reportText } from "../lib/report";
import { toast } from "../lib/toast";

export default function TraceDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [trace, setTrace] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setTrace(null);
    setError("");
    api.trace(id).then(setTrace).catch((e) => setError(e.status === 404 ? "This check was deleted, or it belongs to another account." : e.message));
  }, [id]);

  async function remove() {
    if (!(await confirm({ title: "Delete this check?", message: "It will be removed from your history. This can't be undone.", confirmLabel: "Delete", danger: true }))) return;
    await api.deleteTrace(id);
    window.dispatchEvent(new Event("veril:traces-changed"));
    toast("Check deleted");
    navigate("/history");
  }

  return (
    <>
      <div className="crumbs">
        <span>
          <Link to="/history">History</Link> <span aria-hidden="true">/</span>{" "}
          <span className="here">{trace ? trace.prompt.slice(0, 60) + (trace.prompt.length > 60 ? "…" : "") : "Check"}</span>
        </span>
        {trace && (
          <div className="actions">
            <span title={fullTime(trace.created_at)}>Checked {relativeTime(trace.created_at)}</span>
            <button className="btn" type="button" onClick={async () => toast((await copyText(reportText(trace.result, trace.prompt))) ? "Report copied" : "Couldn't copy")}>
              Copy report
            </button>
            <button className="btn danger" type="button" onClick={remove}>
              <Trash2 aria-hidden="true" /> Delete
            </button>
          </div>
        )}
      </div>
      <div className="page">
        {error && <div className="box empty"><h2>Check not found</h2><p>{error}</p></div>}
        {!trace && !error && <div className="skeleton" style={{ height: 320 }} aria-hidden="true" />}
        {trace && (
          <>
            <QuestionTitle>{trace.prompt}</QuestionTitle>
            <ResultView result={trace.result} response={trace.response} source={trace.source} platform={trace.platform} />
            <p className="hint">Personal data in this check was masked when it was saved.</p>
          </>
        )}
      </div>
    </>
  );
}

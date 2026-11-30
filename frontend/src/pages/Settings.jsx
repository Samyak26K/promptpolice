import { useState } from "react";
import { api, getApiBase, setApiBase } from "../api/client";

export default function Settings({ health }) {
  const [url, setUrl] = useState(getApiBase());
  const [test, setTest] = useState(null);

  async function saveAndTest(e) {
    e.preventDefault();
    setApiBase(url);
    setTest({ state: "checking" });
    try {
      const h = await api.health();
      setTest({ state: "ok", h });
    } catch (err) {
      setTest({ state: "fail", message: err.message });
    }
  }

  const h = test?.h || health;
  const last = h?.llm_last_call;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Settings</h1>
          <p>Where this dashboard sends checks, and what the API is using right now.</p>
        </div>
      </header>

      <div className="settings">
        <section>
          <h2>API address</h2>
          <form className="field" onSubmit={saveAndTest}>
            <span>VeriL API URL</span>
            <div className="inline-form">
              <input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://127.0.0.1:8001" />
              <button className="btn primary" type="submit">
                Save and test
              </button>
            </div>
            <small>Saved in this browser only. Leave empty to use the default from the build.</small>
          </form>
          {test?.state === "checking" && <p className="notice">Connecting…</p>}
          {test?.state === "ok" && <p className="notice">Connected.</p>}
          {test?.state === "fail" && <p className="notice error">{test.message}</p>}
        </section>

        <section>
          <h2>API status</h2>
          {!h || h.backend !== "running" ? (
            <p className="notice error">The API isn't responding at {getApiBase()}.</p>
          ) : (
            <dl className="kv">
              <dt>Language model</dt>
              <dd>
                <span className={`status-dot ${h.llm === "working" ? "ok" : "bad"}`} />
                {h.llm_model} ({h.llm_provider}){h.llm === "working" ? "" : `: ${h.llm_detail || "not working"}`}
              </dd>
              <dt>Last model call</dt>
              <dd>{last ? `${last.ok ? "Succeeded" : `Failed (${last.error})`} with ${last.provider ? `${last.provider}/` : ""}${last.model}` : "None since the API started"}</dd>
              <dt>Google Fact Check</dt>
              <dd>{h.google_fact_check === "configured" ? "Configured" : "Not configured (Wikipedia only)"}</dd>
            </dl>
          )}
        </section>
      </div>
    </div>
  );
}

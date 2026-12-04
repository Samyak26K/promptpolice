import { useState } from "react";
import { Link } from "react-router-dom";
import { api, getSaveChecks, setSaveChecks } from "../api/client";
import { useAuth } from "../lib/auth";
import { toast } from "../lib/toast";

const THEMES = [["dark", "Dark"], ["light", "Light"], ["system", "Match my device"]];

function readTheme() {
  try {
    return localStorage.getItem("veril.theme") || "dark";
  } catch {
    return "dark";
  }
}

export function applyTheme(choice) {
  const dark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = choice === "light" ? "light" : choice === "system" ? (dark ? "dark" : "light") : "dark";
  try {
    localStorage.setItem("veril.theme", choice);
  } catch {
    /* ignore */
  }
}

export default function Settings({ health }) {
  const { user, signOut } = useAuth();
  const [theme, setTheme] = useState(readTheme);
  const [save, setSave] = useState(getSaveChecks);
  const registered = user?.kind === "registered";
  const up = health?.backend === "running";
  const last = health?.llm_last_call;

  async function deleteAll() {
    if (!window.confirm("Delete all your checks and policies? This can't be undone.")) return;
    const res = await api.deleteMyData();
    window.dispatchEvent(new Event("veril:traces-changed"));
    toast(`Deleted ${res.deleted_checks} checks and ${res.deleted_policies} policies`);
  }

  return (
    <>
      <div className="crumbs"><span className="here">Settings</span></div>
      <div className="page">
        <div>
          <h1 className="title">Settings</h1>
          <p className="lede">How VeriL looks, your account and your data.</p>
        </div>

        <section className="box">
          <h2>Appearance</h2>
          <div className="set-row" style={{ paddingTop: 0 }}>
            <div><div className="t">Theme</div><div className="h">Dark is the default.</div></div>
            <div className="seg" role="group" aria-label="Theme">
              {THEMES.map(([v, l]) => (
                <button key={v} type="button" aria-pressed={theme === v} onClick={() => { setTheme(v); applyTheme(v); }}>{l}</button>
              ))}
            </div>
          </div>
        </section>

        <section className="box">
          <h2>Account</h2>
          {registered ? (
            <div className="set-row" style={{ paddingTop: 0 }}>
              <div><div className="t">{user.email}</div><div className="h">Your history, insights and policies sync with the extension.</div></div>
              <button className="btn" type="button" onClick={async () => { await signOut(); toast("Signed out"); }}>Sign out</button>
            </div>
          ) : (
            <div className="set-row" style={{ paddingTop: 0 }}>
              <div>
                <div className="t">Guest</div>
                <div className="h">Your checks are saved to this browser's private guest account. Sign in to keep them and see them in the extension too.</div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <Link className="btn primary" to="/signin">Sign in</Link>
                <Link className="btn" to="/signin?mode=register">Create account</Link>
              </div>
            </div>
          )}
        </section>

        <section className="box">
          <h2>Privacy</h2>
          <div className="rows">
            <div className="set-row" style={{ paddingTop: 0 }}>
              <div><div className="t">Save my checks</div><div className="h">Off: results are shown but not kept in History or Insights. Personal data is always masked before saving.</div></div>
              <label className="switch">
                <input type="checkbox" role="switch" checked={save} aria-label="Save my checks" onChange={(e) => { setSave(e.target.checked); setSaveChecks(e.target.checked); }} />
                <span />
              </label>
            </div>
            <div className="set-row">
              <div><div className="t">Delete all my data</div><div className="h">Removes every check and policy from your account.</div></div>
              <button className="btn danger" type="button" onClick={deleteAll}>Delete all</button>
            </div>
          </div>
        </section>

        <section className="box">
          <h2>Service status</h2>
          {!health ? (
            <p className="muted">Checking…</p>
          ) : !up ? (
            <p className="notice error">VeriL isn't responding right now. Checks will work again when it's back.</p>
          ) : (
            <dl className="status-list">
              <dt>Checking answers</dt>
              <dd><span className={`dot ${health.llm === "working" ? "ok" : "bad"}`} />{health.llm === "working" ? `Working (${health.llm_model})` : "Limited right now"}</dd>
              <dt>Last check</dt>
              <dd>{last ? (last.ok ? `Succeeded with ${last.model}` : "The AI model was busy; a backup is used") : "None since the service started"}</dd>
              <dt>Evidence sources</dt>
              <dd>{health.google_fact_check === "configured" ? "Wikipedia and Google Fact Check" : "Wikipedia"}</dd>
            </dl>
          )}
        </section>
      </div>
    </>
  );
}

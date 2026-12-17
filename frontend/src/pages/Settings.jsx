import PasswordInput from "../components/PasswordInput.jsx";
import { postToExtension } from "../lib/extensionSync";
import { useEffect, useState } from "react";
import { ask, confirm } from "../lib/dialog";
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

export function applyTheme(choice, { at = Date.now(), share = true } = {}) {
  const dark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = choice === "light" ? "light" : choice === "system" ? (dark ? "dark" : "light") : "dark";
  try {
    localStorage.setItem("veril.theme", choice);
    localStorage.setItem("veril.themeAt", String(at));
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event("veril:theme"));
  // Same choice for the VeriL extension in this browser (lib/extensionSync.js).
  if (share) postToExtension({ event: "theme", choice, at });
}

function AccountForms({ user, refresh }) {
  const [name, setName] = useState(user.name || "");
  const [pw, setPw] = useState({ current: "", next: "", again: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => setName(user.name || ""), [user.name]);

  async function saveName(e) {
    e.preventDefault();
    try {
      await api.updateMe(name.trim());
      await refresh();
      toast("Name saved");
    } catch (err) {
      toast(err.message);
    }
  }

  async function savePassword(e) {
    e.preventDefault();
    if (pw.next.length < 8) return toast("New password needs at least 8 characters");
    if (pw.next !== pw.again) return toast("The new passwords don't match");
    setBusy(true);
    try {
      const r = await api.changePassword(pw.current, pw.next);
      setPw({ current: "", next: "", again: "" });
      toast(r.signed_out_devices ? `Password changed. Signed out ${r.signed_out_devices} other device${r.signed_out_devices === 1 ? "" : "s"}.` : "Password changed");
    } catch (err) {
      toast(err.code === "BAD_CREDENTIALS" ? "Your current password is incorrect" : err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form className="set-row" onSubmit={saveName}>
        <div><div className="t">Full name</div><div className="h">Shown in the sidebar and to admins.</div></div>
        <div style={{ display: "flex", gap: 8, minWidth: 0, maxWidth: "100%" }}>
          <input className="input" style={{ width: 220, minWidth: 0, flex: "1 1 auto", height: 36 }} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required aria-label="Full name" autoComplete="name" />
          <button className="btn" type="submit">Save</button>
        </div>
      </form>
      <form className="set-row" onSubmit={savePassword} style={{ alignItems: "flex-start" }}>
        <div><div className="t">Password</div><div className="h">Changing it signs you out on your other devices (this one stays signed in).</div></div>
        <div style={{ display: "grid", gap: 8, width: 220 }}>
          <PasswordInput style={{ height: 36 }} placeholder="Current password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} autoComplete="current-password" aria-label="Current password" />
          <PasswordInput style={{ height: 36 }} placeholder="New password (8+)" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" aria-label="New password" required />
          <PasswordInput style={{ height: 36 }} placeholder="Repeat new password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} autoComplete="new-password" aria-label="Repeat new password" required />
          <button className="btn" type="submit" disabled={busy}>Change password</button>
        </div>
      </form>
    </>
  );
}

export default function Settings({ health }) {
  const { user, signOut, signOutEverywhere, refresh } = useAuth();
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => {
    const sync = () => setTheme(readTheme());
    window.addEventListener("veril:theme", sync);
    return () => window.removeEventListener("veril:theme", sync);
  }, []);
  const [save, setSave] = useState(getSaveChecks);
  const registered = user?.kind === "registered";
  const up = health?.backend === "running";
  const last = health?.llm_last_call;

  async function deleteAll() {
    if (!(await ask({ title: "Delete all your data?", message: "All your checks and policies will be deleted. This can't be undone.", mustType: "DELETE", confirmLabel: "Delete everything", danger: true }))) return;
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
            <div className="rows">
              <div className="set-row" style={{ paddingTop: 0 }}>
                <div><div className="t">{user.email}</div><div className="h">Signing in or out here also signs the VeriL extension in this browser in or out.</div></div>
                <button className="btn" type="button" onClick={async () => { await signOut(); toast("Signed out"); }}>Sign out</button>
              </div>
              <div className="set-row">
                <div><div className="t">Sign out everywhere</div><div className="h">Signs this account out of every browser, computer and extension. Use it if you signed in on a shared or lost device.</div></div>
                <button className="btn" type="button" onClick={async () => {
                  const ok = await confirm({ title: "Sign out everywhere?", message: "You'll be signed out of VeriL on every browser, computer and extension, including this one.", confirmLabel: "Sign out everywhere", danger: true });
                  if (!ok) return;
                  await signOutEverywhere();
                  toast("Signed out everywhere");
                }}>Sign out everywhere</button>
              </div>
              <AccountForms user={user} refresh={refresh} />
            </div>
          ) : (
            <div className="set-row" style={{ paddingTop: 0 }}>
              <div>
                <div className="t">Guest</div>
                <div className="h">Your checks are saved to this browser's private guest account. Sign in to keep them and see them in the extension too.</div>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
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
              <dd>{health.google_fact_check === "configured" ? "Wikipedia, Google Fact Check, news" : "Wikipedia, news"}</dd>
            </dl>
          )}
        </section>
      </div>
    </>
  );
}

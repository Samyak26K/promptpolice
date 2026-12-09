import { useEffect, useState } from "react";
import { confirm } from "../../lib/dialog";
import { admin } from "../../api/client";
import { useAuth } from "../../lib/auth";
import { toast } from "../../lib/toast";
import Pagination, { useClampPage, usePaging, useResetPage } from "../../components/Pagination";

export function AdminSettings() {
  const { user } = useAuth();
  const isSuper = user?.role === "superadmin";
  const [s, setS] = useState(null);
  const [sys, setSys] = useState(null);
  const [limit, setLimit] = useState("");
  const [retention, setRetention] = useState("0");
  const [guestDays, setGuestDays] = useState("30");
  const [error, setError] = useState("");

  const load = () =>
    admin.settings().then((d) => {
      setS(d);
      setLimit(d.default_daily_limit == null ? "" : String(d.default_daily_limit));
      setRetention(String(d.retention_days || 0));
    }).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    admin.system().then(setSys).catch(() => {});
  }, []);

  async function save(body, done = "Settings saved") {
    try {
      const d = await admin.saveSettings(body);
      setS(d);
      toast(done);
    } catch (e) {
      toast(e.message);
    }
  }

  const h = sys?.health;
  return (
    <div className="page">
      <div>
        <h1 className="title">Settings</h1>
        <p className="lede">{isSuper ? "Service-wide settings. Changes apply to everyone within 30 seconds and are recorded in the audit log." : "Only the super admin can change these."}</p>
      </div>
      {error && <p className="notice error">{error}</p>}
      {s && (
        <section className="box">
          <h2>Service</h2>
          <div className="rows">
            <label className="set-row" style={{ paddingTop: 0 }}>
              <span><span className="t" style={{ display: "block" }}>New accounts</span><span className="h">Off: people can still use VeriL as guests, but can't create email accounts.</span></span>
              <span className="switch"><input type="checkbox" role="switch" checked={!!s.signups_enabled} disabled={!isSuper} aria-label="New accounts"
                onChange={(e) => save({ signups_enabled: e.target.checked })} /><span /></span>
            </label>
            <label className="set-row">
              <span><span className="t" style={{ display: "block" }}>Save checks</span><span className="h">Off: no check is stored for anyone (results are still shown). History and Insights stop growing.</span></span>
              <span className="switch"><input type="checkbox" role="switch" checked={!!s.store_checks} disabled={!isSuper} aria-label="Save checks"
                onChange={(e) => save({ store_checks: e.target.checked })} /><span /></span>
            </label>
            <div className="set-row">
              <div><div className="t">Default daily limit</div><div className="h">Checks per user per day (now {s.effective_daily_limit}). Empty = the .env value · 0 = no limit. Users can have their own limit.</div></div>
              <form style={{ display: "flex", gap: 8 }} onSubmit={(e) => {
                e.preventDefault();
                if (limit.trim() === "") return save({ reset_daily_limit: true });
                const v = Number(limit);
                if (!Number.isInteger(v) || v < 0) return toast("Use a whole number");
                save({ default_daily_limit: v });
              }}>
                <input className="input" style={{ width: 110, height: 36 }} value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="From .env" disabled={!isSuper} inputMode="numeric" aria-label="Default daily limit" />
                <button className="btn" type="submit" disabled={!isSuper}>Save</button>
              </form>
            </div>
            <div className="set-row">
              <div><div className="t">Keep checks for</div><div className="h">Older checks are deleted automatically (also at every restart). 0 = keep forever.</div></div>
              <form style={{ display: "flex", gap: 8, alignItems: "center" }} onSubmit={async (e) => {
                e.preventDefault();
                const v = Number(retention);
                if (!Number.isInteger(v) || v < 0) return toast("Use a whole number of days");
                if (v > 0 && !(await confirm({ title: `Keep checks for ${v} days?`, message: `Every check older than ${v} days is deleted now, and from then on automatically.`, confirmLabel: "Delete old checks", danger: true }))) return;
                save({ retention_days: v });
              }}>
                <input className="input" style={{ width: 80, height: 36 }} value={retention} onChange={(e) => setRetention(e.target.value)} disabled={!isSuper} inputMode="numeric" aria-label="Retention in days" />
                <span className="muted">days</span>
                <button className="btn" type="submit" disabled={!isSuper}>Save</button>
              </form>
            </div>
            {isSuper && (
              <div className="set-row">
                <div><div className="t">Clean up unused guests</div><div className="h">Deletes guest IDs with no checks that haven't been used for this many days.</div></div>
                <form style={{ display: "flex", gap: 8, alignItems: "center" }} onSubmit={async (e) => {
                  e.preventDefault();
                  const v = Number(guestDays);
                  if (!Number.isInteger(v) || v < 1) return toast("Use at least 1 day");
                  try {
                    const r = await admin.cleanupGuests(v);
                    toast(`Removed ${r.removed} unused guests`);
                  } catch (err) {
                    toast(err.message);
                  }
                }}>
                  <input className="input" style={{ width: 80, height: 36 }} value={guestDays} onChange={(e) => setGuestDays(e.target.value)} inputMode="numeric" aria-label="Days unused" />
                  <span className="muted">days</span>
                  <button className="btn" type="submit">Clean up</button>
                </form>
              </div>
            )}
          </div>
        </section>
      )}

      <section className="box">
        <h2>System</h2>
        {!sys ? <p className="muted">Checking…</p> : (
          <dl className="status-list">
            <dt>Checking answers</dt>
            <dd><span className={`dot ${h.llm === "working" ? "ok" : "bad"}`} />{h.llm === "working" ? "Working" : `Problem: ${h.llm_detail || "not working"}`}</dd>
            <dt>Main AI</dt><dd>{h.llm_provider} · {h.llm_model}</dd>
            <dt>Backup AI</dt><dd>{sys.llm_backup || "None configured"}</dd>
            <dt>Last AI call</dt><dd>{h.llm_last_call ? (h.llm_last_call.ok ? `OK (${h.llm_last_call.model})` : `Failed: ${h.llm_last_call.error}`) : "None since start"}</dd>
            <dt>Evidence</dt><dd>Wikipedia{h.google_fact_check === "configured" ? " + Google Fact Check" : ""}</dd>
            <dt>Database</dt><dd>{sys.database}</dd>
          </dl>
        )}
      </section>
    </div>
  );
}

const ACTION_LABEL = {
  "user.suspend": "Suspended a user",
  "user.unsuspend": "Unsuspended a user",
  "user.sign_out_all": "Signed a user out everywhere",
  "user.daily_limit": "Changed a daily limit",
  "user.role": "Changed a role",
  "user.delete": "Deleted a user",
  "user.create": "Created an account",
  "user.update": "Edited an account",
  "guests.cleanup": "Cleaned up guests",
  "check.delete": "Deleted a check",
  "policy.create": "Added a policy for everyone",
  "policy.update": "Changed a policy for everyone",
  "policy.delete": "Deleted a policy for everyone",
  "settings.update": "Changed settings",
};

function detailText(r) {
  const d = r.details || {};
  if (r.action === "user.role" || r.action === "user.daily_limit") return `${d.before ?? "default"} → ${d.after ?? "default"}${d.via ? ` (${d.via})` : ""}`;
  if (r.action === "settings.update") return Object.entries(d.changes || {}).map(([k, v]) => `${k}: ${JSON.stringify(v.before)} → ${JSON.stringify(v.after)}`).join(", ");
  return Object.entries(d).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(" · ");
}

export function AdminAudit() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [action, setAction] = useState("");
  const paging = usePaging("admin-audit");
  useResetPage(paging.setPage, [action]);
  useClampPage(data, paging);
  useEffect(() => {
    admin.audit({ action, limit: paging.size, offset: paging.offset }).then(setData).catch((e) => setError(e.message));
  }, [action, paging.size, paging.offset]);

  return (
    <div className="page wide">
      <div className="page-head">
        <div>
          <h1 className="title">Audit log</h1>
          <p className="lede">Every admin action: who did what, to whom, and when. Entries can't be edited or deleted.</p>
        </div>
        <select className="select" style={{ width: "auto", height: 36 }} value={action} onChange={(e) => setAction(e.target.value)} aria-label="Action">
          <option value="">All actions</option>
          {Object.entries(ACTION_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      {error && <p className="notice error">{error}</p>}
      {!data && !error && <div className="skeleton" style={{ height: 240 }} />}
      {data && (data.items.length === 0 ? <div className="box empty"><h2>Nothing yet</h2><p>Admin actions will appear here.</p></div> : (
        <section className="box table-scroll" style={{ padding: 0 }}>
          <table className="ledger">
            <thead><tr><th>When</th><th>Who</th><th>What</th><th className="hide-sm">Details</th></tr></thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.id} style={{ cursor: "default" }}>
                  <td className="muted" title={new Date(r.at).toLocaleString()}>{new Date(r.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</td>
                  <td>{r.actor_email}</td>
                  <td>{ACTION_LABEL[r.action] || r.action}{r.target_type === "user" && r.target_id ? <> · <a href={`/admin/users/${r.target_id}`}>user</a></> : null}</td>
                  <td className="muted hide-sm" style={{ fontSize: 13.5, maxWidth: 380, overflowWrap: "anywhere" }}>{detailText(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      {data && <Pagination total={data.total} page={paging.page} size={paging.size} onPage={paging.setPage} onSize={paging.setSize} label="entries" />}
    </div>
  );
}

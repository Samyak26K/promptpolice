import PasswordInput from "../../components/PasswordInput.jsx";
import { useEffect, useState } from "react";
import { ask, confirm } from "../../lib/dialog";
import { Link, useNavigate, useParams } from "react-router-dom";
import { admin } from "../../api/client";
import { useAuth } from "../../lib/auth";
import { FROM_LABEL, PLATFORM_LABEL, fullTime, relativeTime } from "../../lib/format";
import { toast } from "../../lib/toast";
import { ROLE_LABEL } from "./AdminLayout";

export default function AdminUser() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user: me } = useAuth();
  const [u, setU] = useState(null);
  const [error, setError] = useState("");
  const [limit, setLimit] = useState("");
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const isSuper = me?.role === "superadmin";
  const isMe = me?.id === id;

  const load = () =>
    admin.user(id).then((d) => {
      setU(d);
      setLimit(d.daily_limit == null ? "" : String(d.daily_limit));
      setEmail(d.email || "");
      setFullName(d.name || "");
    }).catch((e) => setError(e.status === 404 ? "This user doesn't exist (it may have been deleted)." : e.message));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function act(fn, done) {
    setBusy(true);
    try {
      const res = await fn();
      if (res && res.id) setU(res);
      toast(done);
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (error) return <div className="page"><div className="box empty"><h2>User not found</h2><p>{error}</p></div></div>;
  if (!u) return <div className="page"><div className="skeleton" style={{ height: 320 }} /></div>;

  const name = u.name || u.email || `Guest ${u.id.slice(0, 8)}`;
  const canManage = !isMe && (u.role === "user" || isSuper);

  return (
    <div className="page">
      <p style={{ margin: 0 }}><Link to="/admin/users" className="muted" style={{ textDecoration: "none" }}>← All users</Link></p>
      <div className="page-head">
        <div>
          <h1 className="title" style={{ fontSize: 30 }}>{name}</h1>
          <p className="lede">
            <span className={`tag ${u.role === "superadmin" ? "red" : u.role === "admin" ? "amber" : ""}`}>{ROLE_LABEL[u.role]}</span>{" "}
            {u.kind === "guest" ? "Guest (no email)" : u.name ? u.email : "Registered account"} · joined {fullTime(u.created_at)}
            {u.suspended && <> · <b style={{ color: "var(--red)" }}>Suspended</b></>}
          </p>
        </div>
      </div>

      <section className="box">
        <h2>Usage</h2>
        <div className="figures">
          <div className="figure"><b>{u.checks}</b><span>checks</span><small>all time</small></div>
          <div className="figure"><b>{u.used_today}</b><span>today</span><small>{u.daily_limit == null ? "default limit" : u.daily_limit < 0 ? "no limit" : `limit ${u.daily_limit}`}</small></div>
          <div className="figure"><b>{u.devices}</b><span>signed-in devices</span><small>{u.last_seen ? `last seen ${relativeTime(u.last_seen)}` : "never used"}</small></div>
          <div className="figure"><b>{u.policies.length}</b><span>own policies</span><small>&nbsp;</small></div>
        </div>
      </section>

      {isSuper && !isMe && (
        <section className="box">
          <h2>Account details</h2>
          <form className="form-grid" onSubmit={async (e) => {
            e.preventDefault();
            const body = {};
            if (fullName.trim() !== (u.name || "")) body.name = fullName.trim();
            if (email.trim() && email.trim().toLowerCase() !== (u.email || "")) body.email = email.trim();
            if (password) {
              if (password.length < 8) return toast("Password needs at least 8 characters");
              body.password = password;
            }
            if (!Object.keys(body).length) return toast("Nothing changed");
            if (body.password && !(await confirm({ title: "Set a new password?", message: `${name} will be signed out on every device and must use the new password.`, confirmLabel: "Set password" }))) return;
            act(() => admin.updateUser(id, body), body.password ? "Account saved, user signed out everywhere" : "Account saved").then(() => setPassword(""));
          }}>
            <label>Full name<input className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={80} placeholder="First and last name" autoComplete="off" /></label>
            <label>Email<input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" autoComplete="off" /></label>
            <label>New password<PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Leave empty to keep it" autoComplete="new-password" /></label>
            <button className="btn primary" type="submit" disabled={busy} style={{ height: 38 }}>Save changes</button>
          </form>
          <p className="muted" style={{ fontSize: 13, margin: "10px 0 0" }}>{u.kind === "guest" ? "Adding an email and password turns this guest into a registered account." : "A new password signs the user out on every device. Passwords are stored hashed; nobody can see the old one."}</p>
        </section>
      )}

      <section className="box">
        <h2>Actions</h2>
        {isMe && <p className="notice" style={{ marginBottom: 12 }}>This is your own account. Ask another super admin to change it.</p>}
        {!isMe && !canManage && <p className="notice" style={{ marginBottom: 12 }}>Only the super admin can change another admin's account.</p>}
        <div className="rows">
          <div className="set-row">
            <div><div className="t">{u.suspended ? "Unsuspend" : "Suspend"}</div><div className="h">{u.suspended ? "Let this user use VeriL again." : "Blocks every request and signs them out on all devices."}</div></div>
            <button className={`btn ${u.suspended ? "" : "danger"}`} type="button" disabled={!canManage || busy}
              onClick={async () => {
                if (u.suspended) return act(() => admin.suspend(id, false), "User unsuspended");
                const reason = await ask({ title: `Suspend ${name}?`, message: "They're signed out everywhere and every request is blocked until you unsuspend them. The reason goes in the audit log.", placeholder: "Reason (optional)", confirmLabel: "Suspend", danger: true });
                if (reason === null) return;
                act(() => admin.suspend(id, true, reason), "User suspended");
              }}>
              {u.suspended ? "Unsuspend" : "Suspend"}
            </button>
          </div>
          <div className="set-row">
            <div><div className="t">Sign out on all devices</div><div className="h">Revokes every token; the extension and dashboard get a new guest next time.</div></div>
            <button className="btn" type="button" disabled={!canManage || busy || !u.devices}
              onClick={async () => (await confirm({ title: "Sign out everywhere?", message: `${name} will be signed out on all ${u.devices} devices.`, confirmLabel: "Sign out all" })) && act(() => admin.signOutAll(id), "Signed out everywhere")}>
              Sign out all
            </button>
          </div>
          <div className="set-row">
            <div><div className="t">Daily check limit</div><div className="h">Empty = service default · -1 = no limit · 0 = checks off</div></div>
            <form style={{ display: "flex", gap: 8 }} onSubmit={(e) => {
              e.preventDefault();
              const v = limit.trim() === "" ? null : Number(limit);
              if (v !== null && (!Number.isInteger(v) || v < -1)) return toast("Use a whole number, -1 or leave it empty");
              act(() => admin.setLimit(id, v), "Daily limit saved");
            }}>
              <input className="input" style={{ width: 110, height: 36 }} value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="Default" inputMode="numeric" aria-label="Daily limit" disabled={!canManage} />
              <button className="btn" type="submit" disabled={!canManage || busy}>Save</button>
            </form>
          </div>
          {isSuper && (
            <div className="set-row">
              <div><div className="t">Role</div><div className="h">Admins manage users and policies. The super admin can also change roles, settings and delete users.</div></div>
              <select className="select" style={{ width: 160, height: 36 }} value={u.role} disabled={isMe || busy || u.kind === "guest"}
                onChange={async (e) => {
                  const role = e.target.value;
                  if (await confirm({ title: `Make ${name} ${ROLE_LABEL[role]}?`, message: role === "user" ? "They lose access to the admin panel." : "They get access to the admin panel. This is recorded in the audit log.", confirmLabel: "Change role" })) act(() => admin.setRole(id, role), "Role changed");
                }}>
                <option value="user">User</option>
                <option value="admin">Admin</option>
                <option value="superadmin">Super admin</option>
              </select>
            </div>
          )}
          {isSuper && (
            <div className="set-row">
              <div><div className="t" style={{ color: "var(--red)" }}>Delete user</div><div className="h">Deletes the account, all {u.checks} checks and their policies. Can't be undone.</div></div>
              <button className="btn danger" type="button" disabled={isMe || busy || u.role === "superadmin"}
                onClick={async () => {
                  if (!(await ask({ title: `Delete ${name}?`, message: `The account, all ${u.checks} checks and their policies are deleted. This can't be undone.`, mustType: "DELETE", confirmLabel: "Delete user", danger: true }))) return;
                  try {
                    const r = await admin.deleteUser(id);
                    toast(`Deleted user and ${r.deleted_checks} checks`);
                    navigate("/admin/users");
                  } catch (e) {
                    toast(e.message);
                  }
                }}>
                Delete
              </button>
            </div>
          )}
        </div>
      </section>

      <section className="box">
        <h2>Devices</h2>
        {u.devices_list.length === 0 ? <p className="muted">No devices.</p> : (
          <div className="rows">
            {u.devices_list.map((d) => (
              <div key={d.id} className="set-row" style={{ padding: "9px 0" }}>
                <span>{d.label} {d.revoked && <span className="tag">signed out</span>}</span>
                <span className="muted" style={{ fontSize: 13.5 }}>added {relativeTime(d.created_at)} · {d.last_used_at ? `used ${relativeTime(d.last_used_at)}` : "never used"}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {u.private && <p className="notice">This is an admin account. Only the super admin can see its checks and policies.</p>}

      {!u.private && <section className="box table-scroll" style={{ paddingBottom: 10 }}>
        <h2>Recent checks</h2>
        {u.recent_checks.length === 0 ? <p className="muted">No checks.</p> : (
          <table className="ledger">
            <tbody>
              {u.recent_checks.map((t) => (
                <tr key={t.id} onClick={() => navigate(`/admin/checks/${t.id}`)}>
                  <td><span className="q">{t.prompt}</span><span className="a">{t.response}</span></td>
                  <td className="num"><span className={`score-chip ${t.risk_level}`}>{Math.round(t.score)}</span></td>
                  <td className="muted hide-sm">{t.platform ? PLATFORM_LABEL[t.platform] || t.platform : FROM_LABEL[t.source]}</td>
                  <td className="num muted">{relativeTime(t.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {u.checks > u.recent_checks.length && <p style={{ margin: "10px 0 0" }}><Link to={`/admin/checks?user_id=${id}`}>See all {u.checks} checks</Link></p>}
      </section>}
    </div>
  );
}

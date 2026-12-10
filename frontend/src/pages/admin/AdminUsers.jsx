import PasswordInput from "../../components/PasswordInput.jsx";
import { useEffect, useState } from "react";
import { UserPlus } from "lucide-react";
import { useAuth } from "../../lib/auth";
import { toast } from "../../lib/toast";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Search } from "lucide-react";
import { admin } from "../../api/client";
import { fullTime, relativeTime } from "../../lib/format";
import { ROLE_LABEL } from "./AdminLayout";
import Pagination, { useClampPage, usePaging, useResetPage } from "../../components/Pagination";


export default function AdminUsers() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") || "");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "admin" });
  const { user: me } = useAuth();
  const isSuper = me?.role === "superadmin";
  const kind = params.get("kind") || "";
  const role = params.get("role") || "";
  const status = params.get("status") || "";
  const query = params.get("q") || "";
  const paging = usePaging("admin-users");
  useClampPage(data, paging);

  const set = (k, v) => {
    const next = new URLSearchParams(params);
    if ((next.get(k) || "") === (v || "")) return;
    v ? next.set(k, v) : next.delete(k);
    next.delete("page");
    setParams(next, { replace: true });
  };

  useEffect(() => {
    const id = setTimeout(() => set("q", q.trim()), 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  useEffect(() => {
    setError("");
    admin.users({ q: query, kind, role, status, limit: paging.size, offset: paging.offset }).then(setData).catch((e) => setError(e.message));
  }, [query, kind, role, status, paging.size, paging.offset, reload]);

  return (
    <div className="page wide">
      <div className="page-head">
        <div>
          <h1 className="title">Users</h1>
          <p className="lede">Everyone with a VeriL account or guest ID. Open a user to {isSuper ? "edit their email or password, " : ""}suspend them, sign them out, change their limit or role.</p>
        </div>
        {isSuper && !creating && <button className="btn primary" type="button" onClick={() => setCreating(true)}><UserPlus size={16} aria-hidden="true" /> New account</button>}
      </div>

      {creating && (
        <section className="box fade-in">
          <h2>New account</h2>
          <form className="form-grid" onSubmit={async (e) => {
            e.preventDefault();
            if (form.password.length < 8) return toast("Password needs at least 8 characters");
            try {
              const u = await admin.createUser(form);
              toast(`Created ${u.name || u.email} as ${ROLE_LABEL[u.role]}`);
              setForm({ name: "", email: "", password: "", role: "admin" });
              setCreating(false);
              setReload((n) => n + 1);
            } catch (err) {
              toast(err.message);
            }
          }}>
            <label>Full name<input className="input" required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="First and last name" autoComplete="off" /></label>
            <label>Email<input className="input" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@example.com" autoComplete="off" /></label>
            <label>Password<PasswordInput required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="8+ characters" autoComplete="new-password" /></label>
            <label>Role
              <select className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                <option value="user">User</option>
                <option value="admin">Admin</option>
                <option value="superadmin">Super admin</option>
              </select>
            </label>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn primary" type="submit" style={{ height: 38 }}>Create</button>
              <button className="btn" type="button" style={{ height: 38 }} onClick={() => setCreating(false)}>Cancel</button>
            </div>
          </form>
          <p className="muted" style={{ fontSize: 13, margin: "10px 0 0" }}>Give the person their email and password; they can sign in on the dashboard and extension right away.</p>
        </section>
      )}

      <section className="box filters" aria-label="Filters">
        <label className="search">
          <Search aria-hidden="true" />
          <input type="search" placeholder="Search by name, email or user ID" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search users" />
        </label>
        <select className="select" value={kind} onChange={(e) => set("kind", e.target.value)} aria-label="Account type">
          <option value="">All accounts</option>
          <option value="registered">With email</option>
          <option value="guest">Guests</option>
        </select>
        <select className="select" value={role} onChange={(e) => set("role", e.target.value)} aria-label="Role">
          <option value="">All roles</option>
          <option value="user">Users</option>
          <option value="admin">Admins</option>
          <option value="superadmin">Super admin</option>
        </select>
        <select className="select" value={status} onChange={(e) => set("status", e.target.value)} aria-label="Status">
          <option value="">Any status</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
        </select>
      </section>

      {error && <p className="notice error">{error}</p>}
      {!data && !error && <div className="skeleton" style={{ height: 260 }} />}
      {data && (data.items.length === 0 ? (
        <div className="box empty"><h2>No users match</h2><p>Clear a filter to see more.</p></div>
      ) : (
        <>
          <section className="box table-scroll" style={{ padding: 0 }}>
            <table className="ledger">
              <thead>
                <tr><th>User</th><th>Role</th><th className="num">Checks</th><th className="num hide-sm">Devices</th><th className="hide-sm">Daily limit</th><th className="num">Last seen</th></tr>
              </thead>
              <tbody className="fade-in">
                {data.items.map((u) => (
                  <tr key={u.id} onClick={() => navigate(`/admin/users/${u.id}`)}>
                    <td>
                      <Link className="q" to={`/admin/users/${u.id}`} onClick={(e) => e.stopPropagation()}>{u.name || u.email || `Guest ${u.id.slice(0, 8)}`}</Link>
                      <span className="a">{u.name && u.email ? `${u.email} · ` : ""}Joined {relativeTime(u.created_at)}{u.suspended ? " · " : ""}{u.suspended && <b style={{ color: "var(--red)" }}>Suspended</b>}</span>
                    </td>
                    <td><span className={`tag ${u.role === "superadmin" ? "red" : u.role === "admin" ? "amber" : ""}`}>{ROLE_LABEL[u.role]}</span></td>
                    <td className="num">{u.checks}</td>
                    <td className="num muted hide-sm">{u.devices}</td>
                    <td className="muted hide-sm">{u.daily_limit == null ? "Default" : u.daily_limit < 0 ? "No limit" : `${u.daily_limit} / day`}</td>
                    <td className="num muted" title={u.last_seen ? fullTime(u.last_seen) : ""}>{u.last_seen ? relativeTime(u.last_seen) : "never"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <Pagination total={data.total} page={paging.page} size={paging.size} onPage={paging.setPage} onSize={paging.setSize} label="users" />
        </>
      ))}
    </div>
  );
}

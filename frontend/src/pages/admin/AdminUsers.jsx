import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Search } from "lucide-react";
import { admin } from "../../api/client";
import { fullTime, relativeTime } from "../../lib/format";
import { ROLE_LABEL } from "./AdminLayout";

const PAGE = 50;

export default function AdminUsers() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") || "");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const kind = params.get("kind") || "";
  const role = params.get("role") || "";
  const status = params.get("status") || "";
  const query = params.get("q") || "";

  const set = (k, v) => {
    const next = new URLSearchParams(params);
    v ? next.set(k, v) : next.delete(k);
    setParams(next, { replace: true });
  };

  useEffect(() => {
    const id = setTimeout(() => set("q", q.trim()), 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  useEffect(() => {
    setError("");
    admin.users({ q: query, kind, role, status, limit: PAGE, offset: 0 }).then(setData).catch((e) => setError(e.message));
  }, [query, kind, role, status]);

  async function more() {
    const d = await admin.users({ q: query, kind, role, status, limit: PAGE, offset: data.items.length });
    setData((prev) => ({ ...d, items: [...prev.items, ...d.items] }));
  }

  return (
    <div className="page wide">
      <div>
        <h1 className="title">Users</h1>
        <p className="lede">Everyone with a VeriL account or guest ID. Open a user to suspend them, sign them out, change their limit or role.</p>
      </div>

      <section className="box filters" aria-label="Filters">
        <label className="search">
          <Search aria-hidden="true" />
          <input type="search" placeholder="Search by email or user ID" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search users" />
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
                      <Link className="q" to={`/admin/users/${u.id}`} onClick={(e) => e.stopPropagation()}>{u.email || `Guest ${u.id.slice(0, 8)}`}</Link>
                      <span className="a">Joined {relativeTime(u.created_at)}{u.suspended ? " · " : ""}{u.suspended && <b style={{ color: "var(--red)" }}>Suspended</b>}</span>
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
          <div className="compose-actions">
            <span className="hint">Showing {data.items.length} of {data.total}</span>
            {data.items.length < data.total && <button className="btn" type="button" onClick={more}>Show more</button>}
          </div>
        </>
      ))}
    </div>
  );
}

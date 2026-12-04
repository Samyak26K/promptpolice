import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../../lib/auth";

const TABS = [
  ["/admin", "Overview", true],
  ["/admin/users", "Users"],
  ["/admin/checks", "All checks"],
  ["/admin/policies", "Policies for everyone"],
  ["/admin/settings", "Settings"],
  ["/admin/audit", "Audit log"],
];

export const ROLE_LABEL = { user: "User", admin: "Admin", superadmin: "Super admin" };

/** Admin area: tab bar + role guard. The server checks the role on every request too. */
export default function AdminLayout() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const current = TABS.find(([to, , end]) => (end ? pathname === to : pathname.startsWith(to)));

  if (!user) return <div className="page"><div className="skeleton" style={{ height: 200 }} /></div>;
  if (user.role !== "admin" && user.role !== "superadmin") {
    return (
      <div className="page">
        <div className="box empty">
          <h2>Admins only</h2>
          <p>This area is for VeriL administrators.</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="crumbs">
        <span>
          <span>Admin</span> <span aria-hidden="true">/</span> <span className="here">{current?.[1] || "Admin"}</span>
        </span>
        <span className={`tag ${user.role === "superadmin" ? "red" : "amber"}`}>{ROLE_LABEL[user.role]}</span>
      </div>
      <nav className="tabs" aria-label="Admin sections">
        {TABS.map(([to, label, end]) => (
          <NavLink key={to} to={to} end={end}>{label}</NavLink>
        ))}
      </nav>
      <Outlet />
    </>
  );
}

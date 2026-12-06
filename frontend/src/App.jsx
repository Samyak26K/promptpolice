import { useEffect, useState } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { BarChart3, History as HistoryIcon, KeyRound, ScanText, Settings as SettingsIcon, ShieldCheck, User } from "lucide-react";
import { api } from "./api/client";
import { useAuth } from "./lib/auth";
import { Toasts } from "./lib/toast";
import Check from "./pages/Check";
import History from "./pages/History";
import TraceDetail from "./pages/TraceDetail";
import Insights from "./pages/Insights";
import Policies from "./pages/Policies";
import Settings from "./pages/Settings";
import SignIn from "./pages/SignIn";
import LinkDevice from "./pages/LinkDevice";
import AdminLayout from "./pages/admin/AdminLayout";
import AdminOverview from "./pages/admin/AdminOverview";
import AdminUsers from "./pages/admin/AdminUsers";
import AdminUser from "./pages/admin/AdminUser";
import { AdminCheck, AdminChecks } from "./pages/admin/AdminChecks";
import { AdminAudit, AdminSettings } from "./pages/admin/AdminSettings";

const NAV = [
  { to: "/", label: "Check an answer", icon: ScanText, end: true },
  { to: "/history", label: "History", icon: HistoryIcon },
  { to: "/insights", label: "Insights", icon: BarChart3 },
  { to: "/policies", label: "Policies", icon: ShieldCheck },
  { to: "/settings", label: "Settings", icon: SettingsIcon },
];

export function Logo({ size = 24 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <rect width="26" height="26" rx="6" fill="var(--ink)" />
      <path d="M7.5 13.5l3.6 3.6 7.4-8.2" fill="none" stroke="var(--bg)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function useHealth() {
  const [health, setHealth] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = () => api.health().then((h) => alive && setHealth(h)).catch(() => alive && setHealth({ backend: "down" }));
    load();
    const id = setInterval(load, 60000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);
  return health;
}

function useRecent(user) {
  const [items, setItems] = useState([]);
  const { pathname } = useLocation();
  useEffect(() => {
    if (!user) return;
    let alive = true;
    const load = () => api.traces({ limit: 5 }).then((d) => alive && setItems(d.items)).catch(() => {});
    load();
    window.addEventListener("veril:traces-changed", load);
    return () => {
      alive = false;
      window.removeEventListener("veril:traces-changed", load);
    };
  }, [user, pathname]);
  return items;
}

function Sidebar({ health }) {
  const { user } = useAuth();
  const recent = useRecent(user);
  const up = health?.backend === "running";
  const ok = up && health.llm === "working";
  const registered = user?.kind === "registered";

  return (
    <aside className="side" aria-label="Main">
      <Link to="/" className="brand">
        <Logo /> VeriL
      </Link>
      <ul className="nav">
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <li key={to}>
            <NavLink to={to} end={end}>
              <Icon aria-hidden="true" />
              {label}
            </NavLink>
          </li>
        ))}
        {(user?.role === "admin" || user?.role === "superadmin") && (
          <li>
            <NavLink to="/admin">
              <KeyRound aria-hidden="true" />
              Admin
            </NavLink>
          </li>
        )}
      </ul>

      {recent.length > 0 && (
        <>
          <p className="side-label">Recent checks</p>
          <ul className="recent">
            {recent.map((t) => (
              <li key={t.id}>
                <Link to={`/history/${t.id}`} title={t.prompt}>
                  <span className={`dot ${t.risk_level}`} aria-label={`${t.risk_level} risk`} />
                  <span>{t.prompt}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="side-foot">
        <span className="status" title={health?.llm_detail || ""}>
          <span className={`dot ${health ? (ok ? "ok" : "bad") : ""}`} />
          {!health ? "Connecting…" : !up ? "Service offline" : ok ? "Checking is working" : "Checking is limited right now"}
        </span>
        <Link to={registered ? "/settings" : "/signin"} className="account">
          <span className="avatar">{registered ? (user.name || user.email)[0].toUpperCase() : <User size={15} aria-hidden="true" />}</span>
          <span style={{ minWidth: 0 }}>
            <b>{registered ? user.name || user.email : "Guest"}</b>
            {registered ? user.name && <small className="muted-small">{user.email}</small> : <small>Sign in to sync</small>}
          </span>
        </Link>
      </div>
    </aside>
  );
}

export default function App() {
  const health = useHealth();
  return (
    <div className="shell">
      <Sidebar health={health} />
      <main className="main">
        <Routes>
          <Route path="/" element={<Check />} />
          <Route path="/history" element={<History />} />
          <Route path="/history/:id" element={<TraceDetail />} />
          <Route path="/insights" element={<Insights />} />
          <Route path="/policies" element={<Policies />} />
          <Route path="/settings" element={<Settings health={health} />} />
          <Route path="/signin" element={<SignIn />} />
          <Route path="/link" element={<LinkDevice />} />
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<AdminOverview />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="users/:id" element={<AdminUser />} />
            <Route path="checks" element={<AdminChecks />} />
            <Route path="checks/:id" element={<AdminCheck />} />
            <Route path="policies" element={<Policies mode="global" />} />
            <Route path="settings" element={<AdminSettings />} />
            <Route path="audit" element={<AdminAudit />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <Toasts />
    </div>
  );
}

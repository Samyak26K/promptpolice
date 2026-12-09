import { Suspense, lazy, useEffect, useState } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { BarChart3, History as HistoryIcon, KeyRound, Menu, Moon, ScanText, Settings as SettingsIcon, ShieldCheck, Sun, User, X } from "lucide-react";
import { api } from "./api/client";
import { useAuth } from "./lib/auth";
import { Toasts } from "./lib/toast";
import { Dialogs } from "./lib/dialog";
import { applyTheme } from "./pages/Settings";
import Check from "./pages/Check";
import Settings from "./pages/Settings";

// Other pages load the first time they're opened, so the first screen downloads less.
const History = lazy(() => import("./pages/History"));
const TraceDetail = lazy(() => import("./pages/TraceDetail"));
const Insights = lazy(() => import("./pages/Insights"));
const Policies = lazy(() => import("./pages/Policies"));
const SignIn = lazy(() => import("./pages/SignIn"));
const LinkDevice = lazy(() => import("./pages/LinkDevice"));
const AdminLayout = lazy(() => import("./pages/admin/AdminLayout"));
const AdminOverview = lazy(() => import("./pages/admin/AdminOverview"));
const AdminUsers = lazy(() => import("./pages/admin/AdminUsers"));
const AdminUser = lazy(() => import("./pages/admin/AdminUser"));
const AdminChecks = lazy(() => import("./pages/admin/AdminChecks").then((m) => ({ default: m.AdminChecks })));
const AdminCheck = lazy(() => import("./pages/admin/AdminChecks").then((m) => ({ default: m.AdminCheck })));
const AdminSettings = lazy(() => import("./pages/admin/AdminSettings").then((m) => ({ default: m.AdminSettings })));
const AdminAudit = lazy(() => import("./pages/admin/AdminSettings").then((m) => ({ default: m.AdminAudit })));

function PageLoading() {
  return <div className="page" aria-busy="true"><div className="skeleton" style={{ height: 34, width: 240 }} /><div className="skeleton" style={{ height: 260, marginTop: 18 }} /></div>;
}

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
    // The free server sleeps when idle and takes ~30-60 s to wake. While it's unreachable, retry every
    // 5 s (up to ~2 min) and say it's starting, instead of showing "offline" for a whole minute.
    let alive = true;
    let timer;
    let fails = 0;
    const load = () =>
      api
        .health()
        .then((h) => {
          if (!alive) return;
          fails = 0;
          setHealth(h);
          timer = setTimeout(load, 60000);
        })
        .catch(() => {
          if (!alive) return;
          fails += 1;
          setHealth({ backend: fails <= 24 ? "waking" : "down" });
          timer = setTimeout(load, fails <= 24 ? 5000 : 15000);
        });
    load();
    // A check or any other request just reached the server while we show "starting"/"offline":
    // re-check now instead of waiting for the next timer.
    const onOk = () => {
      if (fails > 0) {
        clearTimeout(timer);
        fails = 0;
        load();
      }
    };
    window.addEventListener("veril:api-ok", onOk);
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener("veril:api-ok", onOk);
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

function useThemeToggle() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || "dark");
  useEffect(() => {
    const sync = () => setTheme(document.documentElement.dataset.theme || "dark");
    window.addEventListener("veril:theme", sync);
    return () => window.removeEventListener("veril:theme", sync);
  }, []);
  return [theme, () => applyTheme(theme === "dark" ? "light" : "dark")];
}

function ThemeButton() {
  const [theme, toggle] = useThemeToggle();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button type="button" className="icon-btn" onClick={toggle} aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`}>
      {theme === "dark" ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
    </button>
  );
}

function Sidebar({ health, open, onClose }) {
  const { user } = useAuth();
  const recent = useRecent(user);
  const up = health?.backend === "running";
  const ok = up && health.llm === "working";
  const registered = user?.kind === "registered";

  return (
    <aside className={`side ${open ? "open" : ""}`} aria-label="Main" id="side-nav">
      <div className="side-top">
        <Link to="/" className="brand">
          <Logo /> VeriL
        </Link>
        <ThemeButton />
        <button type="button" className="icon-btn side-close" onClick={onClose} aria-label="Close menu"><X size={18} aria-hidden="true" /></button>
      </div>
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
          {!health ? "Connecting…" : health.backend === "waking" ? "Starting up, about a minute…" : !up ? "Service offline" : ok ? "Checking is working" : "Checking is limited right now"}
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
  const [menu, setMenu] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setMenu(false), [pathname]);
  useEffect(() => {
    if (!menu) return;
    const onKey = (e) => e.key === "Escape" && setMenu(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu]);
  return (
    <div className="shell">
      <header className="topbar">
        <button type="button" className="icon-btn" onClick={() => setMenu(true)} aria-label="Open menu" aria-expanded={menu} aria-controls="side-nav"><Menu size={19} aria-hidden="true" /></button>
        <Link to="/" className="brand"><Logo size={22} /> VeriL</Link>
        <ThemeButton />
      </header>
      <Sidebar health={health} open={menu} onClose={() => setMenu(false)} />
      {menu && <div className="scrim" onClick={() => setMenu(false)} aria-hidden="true" />}
      <main className="main">
        <Suspense fallback={<PageLoading />}>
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
        </Suspense>
      </main>
      <Toasts />
      <Dialogs />
    </div>
  );
}

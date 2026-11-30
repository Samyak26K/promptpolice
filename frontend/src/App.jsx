import { useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import { BarChart3, History as HistoryIcon, Moon, ScanText, Settings as SettingsIcon, ShieldCheck, Sun } from "lucide-react";
import { api } from "./api/client";
import Analyze from "./pages/Analyze";
import History from "./pages/History";
import TraceDetail from "./pages/TraceDetail";
import Insights from "./pages/Insights";
import Policies from "./pages/Policies";
import Settings from "./pages/Settings";

const NAV = [
  { to: "/", label: "Check an answer", icon: ScanText, end: true },
  { to: "/history", label: "History", icon: HistoryIcon },
  { to: "/insights", label: "Insights", icon: BarChart3 },
  { to: "/policies", label: "Policies", icon: ShieldCheck },
  { to: "/settings", label: "Settings", icon: SettingsIcon },
];

function useTheme() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || "");
  const effective =
    theme || (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const toggle = () => {
    const next = effective === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("veril.theme", next);
    } catch {
      /* ignore */
    }
    setTheme(next);
  };
  return { effective, toggle };
}

function useHealth() {
  const [health, setHealth] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      api.health().then((h) => alive && setHealth(h)).catch(() => alive && setHealth({ backend: "down" }));
    load();
    const id = setInterval(load, 60000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);
  return health;
}

export default function App() {
  const { effective, toggle } = useTheme();
  const health = useHealth();
  const up = health && health.backend === "running";
  const llmOk = up && health.llm === "working";

  return (
    <div className="shell">
      <nav className="nav" aria-label="Main">
        <NavLink to="/" className="wordmark" aria-label="VeriL home">
          <b>Veri<i>L</i></b>
          <span>answer checker</span>
        </NavLink>
        <ul>
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <li key={to}>
              <NavLink to={to} end={end}>
                <Icon aria-hidden="true" />
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
        <div className="nav-foot">
          <span title={health?.llm_detail || ""}>
            <span className={`status-dot ${health ? (llmOk ? "ok" : "bad") : ""}`} />
            {!health ? "Connecting…" : !up ? "API offline" : llmOk ? `${health.llm_model}` : "Model unavailable"}
          </span>
          <button className="btn ghost sm" onClick={toggle} type="button">
            {effective === "dark" ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
            {effective === "dark" ? "Light theme" : "Dark theme"}
          </button>
        </div>
      </nav>
      <main className="main">
        <Routes>
          <Route path="/" element={<Analyze />} />
          <Route path="/history" element={<History />} />
          <Route path="/history/:id" element={<TraceDetail />} />
          <Route path="/insights" element={<Insights />} />
          <Route path="/policies" element={<Policies />} />
          <Route path="/settings" element={<Settings health={health} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}

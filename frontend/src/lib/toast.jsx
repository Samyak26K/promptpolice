import { useEffect, useRef, useState } from "react";
import { AlertCircle, Check, X } from "lucide-react";

/** toast("Copied") or toast("Couldn't save", { tone: "error" }) from anywhere; <Toasts /> renders them.
 *  Tone is guessed from the wording when not given. Hover pauses the timer. */
const ERROR_WORDS = /\b(couldn'?t|can'?t|cannot|failed|error|invalid|not allowed|wrong|denied|expired|too many|needs?|use a|nothing changed)\b/i;
const LIFE = 3800;

export function toast(message, opts = {}) {
  window.dispatchEvent(new CustomEvent("veril:toast", { detail: { message: String(message), ...opts } }));
}

function Toast({ t, onDone }) {
  const [leaving, setLeaving] = useState(false);
  const left = useRef(LIFE);
  const started = useRef(Date.now());
  const timer = useRef(null);

  const close = () => {
    clearTimeout(timer.current);
    setLeaving(true);
    setTimeout(onDone, 180);
  };
  const run = () => {
    started.current = Date.now();
    timer.current = setTimeout(close, left.current);
  };
  const pause = () => {
    clearTimeout(timer.current);
    left.current -= Date.now() - started.current;
  };
  useEffect(() => {
    run();
    return () => clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const Icon = t.tone === "error" ? AlertCircle : Check;
  return (
    <div className={`toast ${t.tone} ${leaving ? "leaving" : ""}`} onMouseEnter={pause} onMouseLeave={run}
      role={t.tone === "error" ? "alert" : "status"}>
      <span className="toast-icon"><Icon size={15} aria-hidden="true" /></span>
      <span className="toast-msg">{t.message}</span>
      <button type="button" className="toast-x" onClick={close} aria-label="Dismiss"><X size={14} aria-hidden="true" /></button>
      <span className="toast-bar" style={{ animationDuration: `${LIFE}ms` }} aria-hidden="true" />
    </div>
  );
}

export function Toasts() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    const on = (e) => {
      const d = typeof e.detail === "string" ? { message: e.detail } : e.detail;
      const tone = d.tone || (ERROR_WORDS.test(d.message) ? "error" : "ok");
      setItems((s) => [...s.slice(-2), { id: Math.random(), message: d.message, tone }]);
    };
    window.addEventListener("veril:toast", on);
    return () => window.removeEventListener("veril:toast", on);
  }, []);
  return (
    <div className="toasts" aria-live="polite">
      {items.map((t) => (
        <Toast key={t.id} t={t} onDone={() => setItems((s) => s.filter((x) => x.id !== t.id))} />
      ))}
    </div>
  );
}

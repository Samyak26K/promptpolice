import { useEffect, useState } from "react";

/** Tiny toast: toast("Copied") from anywhere; <Toasts /> renders them. */
export function toast(message) {
  window.dispatchEvent(new CustomEvent("veril:toast", { detail: message }));
}

export function Toasts() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    const on = (e) => {
      const id = Math.random();
      setItems((s) => [...s, { id, message: e.detail }]);
      setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), 2600);
    };
    window.addEventListener("veril:toast", on);
    return () => window.removeEventListener("veril:toast", on);
  }, []);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <div className="toast" key={t.id}>{t.message}</div>
      ))}
    </div>
  );
}

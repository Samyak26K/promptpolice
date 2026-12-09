import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";

/** "Continue with Google" using Google Identity Services. Renders nothing until the server has a
 *  GOOGLE_CLIENT_ID (GET /auth/providers), so the page never shows a button that can't work.
 *  We show Google's own button (an iframe). Google ignores clicks on a hidden/covered button
 *  (clickjacking protection), so it must stay visible; we theme it to match dark/light. */
let scriptPromise;
function loadScript() {
  scriptPromise ||= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = resolve;
    s.onerror = () => {
      scriptPromise = null;
      reject(new Error("Couldn't load Google sign-in"));
    };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

const currentTheme = () => document.documentElement.dataset.theme || "dark";

export default function GoogleButton({ onCredential, onReady }) {
  const wrap = useRef(null);
  const box = useRef(null);
  const [clientId, setClientId] = useState(null);
  const [theme, setTheme] = useState(currentTheme);
  const cb = useRef(onCredential);
  cb.current = onCredential;

  useEffect(() => {
    api.providers().then((p) => setClientId(p.google_client_id || null)).catch(() => {});
    const sync = () => setTheme(currentTheme());
    window.addEventListener("veril:theme", sync);
    return () => window.removeEventListener("veril:theme", sync);
  }, []);

  useEffect(() => {
    if (!clientId) return;
    let alive = true;
    loadScript().then(() => {
      if (!alive || !box.current) return;
      window.google.accounts.id.initialize({ client_id: clientId, callback: (r) => cb.current(r.credential) });
      box.current.innerHTML = "";
      window.google.accounts.id.renderButton(box.current, {
        type: "standard",
        theme: theme === "light" ? "outline" : "filled_black",
        size: "large",
        shape: "pill",
        text: "continue_with",
        logo_alignment: "left",
        width: Math.min(400, Math.max(220, wrap.current?.offsetWidth || 360)),
      });
      onReady?.(true);
    }).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, theme]);

  if (!clientId) return null;
  return (
    <div ref={wrap} className="google-btn">
      <div ref={box} className="google-real" />
    </div>
  );
}

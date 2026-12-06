import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";

/** "Sign in with Google" using Google Identity Services. Renders nothing until the server has a
 *  GOOGLE_CLIENT_ID (GET /auth/providers), so the page never shows a button that can't work. */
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

export default function GoogleButton({ onCredential, onReady }) {
  const box = useRef(null);
  const [clientId, setClientId] = useState(null);
  const cb = useRef(onCredential);
  cb.current = onCredential;

  useEffect(() => {
    api.providers().then((p) => setClientId(p.google_client_id || null)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!clientId) return;
    let alive = true;
    loadScript().then(() => {
      if (!alive || !box.current) return;
      const dark = document.documentElement.dataset.theme !== "light";
      window.google.accounts.id.initialize({ client_id: clientId, callback: (r) => cb.current(r.credential) });
      window.google.accounts.id.renderButton(box.current, {
        theme: dark ? "filled_black" : "outline", size: "large", shape: "rectangular", text: "continue_with",
        width: Math.min(400, box.current.offsetWidth || 360),
      });
      onReady?.(true);
    }).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);

  if (!clientId) return null;
  return <div ref={box} className="google-btn" />;
}

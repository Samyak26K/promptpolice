import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";

/**
 * "View in dashboard" from the extension opens /link#code=…&trace=…
 * The one-time code (2 minutes) signs this browser in as the extension's user, then shows the check.
 */
export default function LinkDevice() {
  const { redeem } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const done = useRef(false);

  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const code = params.get("code");
    const trace = params.get("trace");
    // Which page the extension link was for (e.g. "Edit policies" → /policies). Only known pages.
    const page = ["history", "policies", "insights", "settings"].includes(params.get("page")) ? `/${params.get("page")}` : "";
    const target = trace ? `/history/${encodeURIComponent(trace)}` : page || "/";
    window.history.replaceState({}, "", "/link");
    if (!code) {
      navigate(target, { replace: true });
      return;
    }
    redeem(code)
      .then(() => {
        window.dispatchEvent(new Event("veril:traces-changed"));
        navigate(target, { replace: true });
      })
      .catch(() => setError("This link has expired or was already used. Open the dashboard again from the extension."));
  }, [redeem, navigate]);

  return (
    <div className="auth">
      {error ? (
        <>
          <h1 className="title" style={{ fontSize: 26 }}>Link expired</h1>
          <p className="muted">{error}</p>
          <Link className="btn" to="/">Go to the dashboard</Link>
        </>
      ) : (
        <>
          <h1 className="title" style={{ fontSize: 26 }}>Opening your check…</h1>
          <div className="skeleton" style={{ height: 80 }} aria-hidden="true" />
        </>
      )}
    </div>
  );
}

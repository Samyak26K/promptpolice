import PasswordInput from "../components/PasswordInput.jsx";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Logo } from "../App";
import { useAuth } from "../lib/auth";
import { toast } from "../lib/toast";
import GoogleButton from "../components/GoogleButton";

export default function SignIn() {
  const [params] = useSearchParams();
  const [mode, setMode] = useState(params.get("mode") === "register" ? "register" : "signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [googleOn, setGoogleOn] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { user, signIn, register, google } = useAuth();
  const navigate = useNavigate();
  const registering = mode === "register";

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await (registering ? register(name.trim(), email.trim(), password) : signIn(email.trim(), password));
      window.dispatchEvent(new Event("veril:traces-changed"));
      toast(registering ? "Account created" : "Signed in");
      navigate("/");
    } catch (err) {
      setError(
        err.code === "BAD_CREDENTIALS" ? "That email and password don't match."
          : err.code === "ACCOUNT_SUSPENDED" ? "This account has been suspended. Contact the VeriL team."
          : err.code === "EMAIL_TAKEN" ? "There's already an account with that email. Sign in instead."
          : err.message,
      );
    } finally {
      setBusy(false);
    }
  }

  if (user?.kind === "registered") {
    return (
      <div className="auth">
        <h1 className="title" style={{ fontSize: 28 }}>You're signed in</h1>
        <p className="muted">as {user.name ? `${user.name} (${user.email})` : user.email}. You can sign out in Settings.</p>
      </div>
    );
  }

  return (
    <div className="auth fade-in">
      <Logo size={36} />
      <div>
        <h1 className="title" style={{ fontSize: 28 }}>{registering ? "Create your account" : "Sign in to VeriL"}</h1>
        <p className="muted" style={{ margin: "4px 0 0" }}>See the same history, insights and policies here and in the extension.</p>
      </div>
      <GoogleButton onReady={setGoogleOn} onCredential={async (credential) => {
        setError("");
        try {
          await google(credential);
          window.dispatchEvent(new Event("veril:traces-changed"));
          toast("Signed in with Google");
          navigate("/");
        } catch (err) {
          setError(err.message);
        }
      }} />
      {googleOn && <div className="divider">or</div>}
      <form onSubmit={submit}>
        {registering && (
          <label className="field">
            <span>Full name</span>
            <input className="input" type="text" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your full name" maxLength={80} required />
          </label>
        )}
        <label className="field">
          <span>Email</span>
          <input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required />
        </label>
        <label className="field">
          <span>Password</span>
          <PasswordInput autoComplete={registering ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} minLength={registering ? 8 : undefined} required />
          {registering && <small>At least 8 characters.</small>}
        </label>
        {error && <p className="notice error" role="alert">{error}</p>}
        <button className="btn primary lg" type="submit" disabled={busy}>{registering ? "Create account" : "Sign in"}</button>
      </form>
      <p className="alt">
        {registering ? "Already have an account? " : "New here? "}
        <button type="button" className="link-btn" onClick={() => { setMode(registering ? "signin" : "register"); setError(""); }}>
          {registering ? "Sign in" : "Create an account"}
        </button>
      </p>
      <p className="dashed">Your guest checks and policies move into your account when you sign in. VeriL works without an account too.</p>
    </div>
  );
}

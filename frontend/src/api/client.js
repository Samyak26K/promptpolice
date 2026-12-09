// The API address is fixed at build time (VITE_API_BASE_URL); users never see or change it.
const API_BASE = (import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
const TOKEN_KEY = "veril.token";

export class ApiError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

let memoryToken = "";
let guestPromise = null;

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || memoryToken;
  } catch {
    return memoryToken;
  }
}

export function setToken(token) {
  memoryToken = token || "";
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage unavailable: token lives for this page only */
  }
}

/** "Save my checks" (Settings → Privacy). Off: results are shown but not kept. */
export function getSaveChecks() {
  try {
    return localStorage.getItem("veril.saveChecks") !== "off";
  } catch {
    return true;
  }
}

export function setSaveChecks(on) {
  try {
    localStorage.setItem("veril.saveChecks", on ? "on" : "off");
  } catch {
    /* ignore */
  }
}

/** Every browser gets a private guest account on first use; signing in is optional. */
async function ensureToken() {
  const existing = getToken();
  if (existing) return existing;
  guestPromise ||= rawRequest("/api/v1/auth/guest", { method: "POST", body: { label: "dashboard" } })
    .then((d) => {
      setToken(d.token);
      return d.token;
    })
    .finally(() => {
      guestPromise = null;
    });
  return guestPromise;
}

const PUBLIC = ["/health", "/api/v1/auth/guest", "/api/v1/auth/link-code/redeem", "/api/v1/auth/providers"];

async function request(path, opts = {}, retried = false) {
  const needsToken = !PUBLIC.includes(path);
  const token = needsToken ? await ensureToken() : opts.token || "";
  try {
    return await rawRequest(path, { ...opts, token });
  } catch (e) {
    if (e.status === 401 && needsToken && !retried && path !== "/api/v1/auth/login") {
      // Only forget the token if it's still the one that failed. A request sent with the old guest
      // token can come back 401 just after a sign-in (the guest token is retired); clearing then
      // would throw away the new signed-in token and silently sign the user out again.
      if (getToken() === token) {
        setToken(""); // stale token (signed out elsewhere, database reset): new guest
        window.dispatchEvent(new Event("veril:auth-changed"));
      }
      return request(path, opts, true);
    }
    throw e;
  }
}

async function rawRequest(path, { method = "GET", body, query, token } = {}) {
  const url = new URL(`${API_BASE}${path}`);
  Object.entries(query || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "" && v !== false) url.searchParams.set(k, String(v));
  });

  let res;
  try {
    res = await fetch(url, {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError("VeriL can't be reached right now. Check your connection and try again.", "NETWORK", 0);
  }

  // Any answer from the server proves it's up: lets the sidebar drop a stale "Service offline".
  window.dispatchEvent(new Event("veril:api-ok"));
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = data?.error || {};
    let message = err.message || (typeof data?.detail === "string" ? data.detail : "") || `Request failed (${res.status})`;
    if (Array.isArray(data?.detail)) message = "Please check the form and try again.";
    throw new ApiError(message, err.code || "REQUEST_FAILED", res.status);
  }
  return data;
}

export const api = {
  health: () => request("/health"),
  evaluate: (payload) => request("/api/v1/evaluate", { method: "POST", body: { source: "dashboard", store: getSaveChecks(), ...payload } }),
  traces: (query) => request("/api/v1/traces", { query }),
  trace: (id) => request(`/api/v1/traces/${encodeURIComponent(id)}`),
  deleteTrace: (id) => request(`/api/v1/traces/${encodeURIComponent(id)}`, { method: "DELETE" }),
  clearTraces: () => request("/api/v1/traces", { method: "DELETE" }),
  stats: (days) => request("/api/v1/stats", { query: { days } }),
  policies: () => request("/api/v1/policies"),
  createPolicy: (p) => request("/api/v1/policies", { method: "POST", body: p }),
  updatePolicy: (id, p) => request(`/api/v1/policies/${encodeURIComponent(id)}`, { method: "PATCH", body: p }),
  deletePolicy: (id) => request(`/api/v1/policies/${encodeURIComponent(id)}`, { method: "DELETE" }),
  builtinRules: () => request("/api/v1/builtin-rules"),
  saveBuiltinRules: (s) => request("/api/v1/builtin-rules", { method: "PUT", body: s }),
  resetBuiltinRules: () => request("/api/v1/builtin-rules", { method: "DELETE" }),

  me: () => request("/api/v1/auth/me"),
  register: (name, email, password) => request("/api/v1/auth/register", { method: "POST", body: { name, email, password, label: "dashboard" } }),
  providers: () => request("/api/v1/auth/providers"),
  google: (credential) => request("/api/v1/auth/google", { method: "POST", body: { credential, label: "dashboard (Google)" } }),
  updateMe: (name) => request("/api/v1/auth/me", { method: "PATCH", body: { name } }),
  changePassword: (current_password, new_password) => request("/api/v1/auth/password", { method: "POST", body: { current_password, new_password } }),
  login: (email, password) => request("/api/v1/auth/login", { method: "POST", body: { email, password, label: "dashboard" } }),
  logout: () => request("/api/v1/auth/logout", { method: "POST" }),
  logoutAll: () => request("/api/v1/auth/logout-all", { method: "POST" }),
  linkCode: () => request("/api/v1/auth/link-code", { method: "POST" }),
  redeemLinkCode: (code) => request("/api/v1/auth/link-code/redeem", { method: "POST", body: { code, label: "dashboard" } }),
  deleteMyData: () => request("/api/v1/me/data", { method: "DELETE" }),
};

/** Admin panel (server checks the role on every call). */
export const admin = {
  overview: (days) => request("/api/v1/admin/overview", { query: { days } }),
  users: (query) => request("/api/v1/admin/users", { query }),
  user: (id) => request(`/api/v1/admin/users/${encodeURIComponent(id)}`),
  suspend: (id, suspended, reason = "") => request(`/api/v1/admin/users/${encodeURIComponent(id)}/suspend`, { method: "POST", body: { suspended, reason } }),
  signOutAll: (id) => request(`/api/v1/admin/users/${encodeURIComponent(id)}/sign-out`, { method: "POST" }),
  setLimit: (id, daily_limit) => request(`/api/v1/admin/users/${encodeURIComponent(id)}/limit`, { method: "PATCH", body: { daily_limit } }),
  setRole: (id, role) => request(`/api/v1/admin/users/${encodeURIComponent(id)}/role`, { method: "PATCH", body: { role } }),
  createUser: (body) => request("/api/v1/admin/users", { method: "POST", body }),
  updateUser: (id, body) => request(`/api/v1/admin/users/${encodeURIComponent(id)}`, { method: "PATCH", body }),
  deleteUser: (id) => request(`/api/v1/admin/users/${encodeURIComponent(id)}`, { method: "DELETE" }),
  cleanupGuests: (older_than_days) => request("/api/v1/admin/users/cleanup-guests", { method: "POST", body: { older_than_days } }),
  checks: (query) => request("/api/v1/admin/checks", { query }),
  check: (id) => request(`/api/v1/admin/checks/${encodeURIComponent(id)}`),
  deleteCheck: (id) => request(`/api/v1/admin/checks/${encodeURIComponent(id)}`, { method: "DELETE" }),
  policies: () => request("/api/v1/admin/policies"),
  createPolicy: (p) => request("/api/v1/admin/policies", { method: "POST", body: p }),
  updatePolicy: (id, p) => request(`/api/v1/admin/policies/${encodeURIComponent(id)}`, { method: "PATCH", body: p }),
  deletePolicy: (id) => request(`/api/v1/admin/policies/${encodeURIComponent(id)}`, { method: "DELETE" }),
  settings: () => request("/api/v1/admin/settings"),
  saveSettings: (body) => request("/api/v1/admin/settings", { method: "PUT", body }),
  audit: (query) => request("/api/v1/admin/audit", { query }),
  system: () => request("/api/v1/admin/system"),
};

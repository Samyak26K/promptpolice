const STORAGE_KEY = "veril.apiBaseUrl";
const DEFAULT_BASE = (import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8001").replace(/\/$/, "");

export function getApiBase() {
  try {
    return (localStorage.getItem(STORAGE_KEY) || DEFAULT_BASE).replace(/\/$/, "");
  } catch {
    return DEFAULT_BASE;
  }
}

export function setApiBase(url) {
  try {
    if (url && url.trim()) localStorage.setItem(STORAGE_KEY, url.trim().replace(/\/$/, ""));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable: keep default */
  }
}

export class ApiError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const TOKEN_KEY = "veril.token";
let guestPromise = null;

function readToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage unavailable: token lives for this page only */
  }
}

/** Every browser gets a private guest account on first use; no sign-in screen needed. */
async function ensureToken() {
  const existing = readToken();
  if (existing) return existing;
  guestPromise ||= fetch(`${getApiBase()}/api/v1/auth/guest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "dashboard" }),
  })
    .then((r) => r.json())
    .then((d) => {
      setToken(d.token);
      return d.token;
    })
    .finally(() => {
      guestPromise = null;
    });
  return guestPromise;
}

async function request(path, opts = {}, retried = false) {
  const token = path.startsWith("/api/v1/") && !path.startsWith("/api/v1/auth/guest") ? await ensureToken().catch(() => "") : "";
  try {
    return await rawRequest(path, { ...opts, token });
  } catch (e) {
    if (e.status === 401 && token && !retried) {
      setToken(""); // stale token (e.g. database reset): get a fresh guest and retry once
      return request(path, opts, true);
    }
    throw e;
  }
}

async function rawRequest(path, { method = "GET", body, query, token } = {}) {
  const url = new URL(`${getApiBase()}${path}`);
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
    throw new ApiError(`Can't reach the VeriL API at ${getApiBase()}. Check that the backend is running, or change the address in Settings.`, "NETWORK", 0);
  }

  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = data?.error || {};
    const message = err.message || data?.detail || `Request failed with status ${res.status}`;
    throw new ApiError(typeof message === "string" ? message : "Request failed", err.code || "REQUEST_FAILED", res.status);
  }
  return data;
}

export const api = {
  health: () => request("/health"),
  evaluate: (payload) => request("/api/v1/evaluate", { method: "POST", body: { source: "dashboard", ...payload } }),
  traces: (query) => request("/api/v1/traces", { query }),
  trace: (id) => request(`/api/v1/traces/${encodeURIComponent(id)}`),
  deleteTrace: (id) => request(`/api/v1/traces/${encodeURIComponent(id)}`, { method: "DELETE" }),
  stats: (days) => request("/api/v1/stats", { query: { days } }),
  policies: () => request("/api/v1/policies"),
  createPolicy: (p) => request("/api/v1/policies", { method: "POST", body: p }),
  updatePolicy: (id, p) => request(`/api/v1/policies/${encodeURIComponent(id)}`, { method: "PATCH", body: p }),
  deletePolicy: (id) => request(`/api/v1/policies/${encodeURIComponent(id)}`, { method: "DELETE" }),
};

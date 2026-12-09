import { API_BASE_URL } from "../config.js";

const TOKEN_KEY = "veril.token";

export class ApiError extends Error {
  constructor(message, code = "REQUEST_FAILED", status = 0) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

async function readToken() {
  const stored = await chrome.storage.local.get(TOKEN_KEY);
  return String(stored?.[TOKEN_KEY] || "");
}

export async function setToken(token) {
  if (token) await chrome.storage.local.set({ [TOKEN_KEY]: token });
  else await chrome.storage.local.remove(TOKEN_KEY);
}

let guestPromise = null;

/** The extension gets a private guest account on first use (no login needed). */
async function ensureToken() {
  const saved = await readToken();
  if (saved) return saved;
  guestPromise ||= raw("/api/v1/auth/guest", { method: "POST", body: { label: "extension" } })
    .then(async (d) => {
      await setToken(d.token);
      return d.token;
    })
    .finally(() => {
      guestPromise = null;
    });
  return guestPromise;
}

async function raw(path, { method = "GET", body, query, token, timeoutMs = 40000 } = {}) {
  const url = new URL(`${API_BASE_URL}${path}`);
  Object.entries(query || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "" && v !== false) url.searchParams.set(k, String(v));
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (e) {
    if (e?.name === "AbortError") throw new ApiError("The check took too long. Try again.", "TIMEOUT", 504);
    throw new ApiError("VeriL isn't reachable right now.", "OFFLINE", 0);
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = data?.error || {};
    const message = err.message || (typeof data?.detail === "string" ? data.detail : "") || `Request failed (${res.status})`;
    throw new ApiError(message, err.code || `HTTP_${res.status}`, res.status);
  }
  return data;
}

const PUBLIC = new Set(["/health", "/api/v1/auth/guest"]);

export async function request(path, opts = {}, retried = false) {
  const token = PUBLIC.has(path) ? "" : await ensureToken();
  try {
    return await raw(path, { ...opts, token });
  } catch (e) {
    if (e.status === 401 && token && !retried && path !== "/api/v1/auth/login") {
      // Only forget it if it's still the token that failed (a sign-in may have replaced it meanwhile).
      if ((await readToken()) === token) await setToken(""); // stale token: new guest, retry once
      return request(path, opts, true);
    }
    throw e;
  }
}

export const api = {
  health: () => request("/health", { timeoutMs: 8000 }),
  evaluate: (payload) => request("/api/v1/evaluate", { method: "POST", body: { source: "extension", ...payload } }),
  optimize: (prompt, timeoutMs = 12000) => request("/api/v1/prompt/optimize", { method: "POST", body: { prompt }, timeoutMs }),
  traces: (query) => request("/api/v1/traces", { query }),
  policies: () => request("/api/v1/policies"),
  builtinRules: () => request("/api/v1/builtin-rules"),
  me: () => request("/api/v1/auth/me"),
  linkCode: () => request("/api/v1/auth/link-code", { method: "POST" }),
  login: (email, password) => request("/api/v1/auth/login", { method: "POST", body: { email, password, label: "extension" } }),
  register: (email, password, name) => request("/api/v1/auth/register", { method: "POST", body: { name, email, password, label: "extension" } }),
  logout: () => request("/api/v1/auth/logout", { method: "POST" }),
  redeem: (code) => request("/api/v1/auth/link-code/redeem", { method: "POST", body: { code, label: "extension" } }),
  providers: () => request("/api/v1/auth/providers", { timeoutMs: 8000 }),
  google: (credential) => request("/api/v1/auth/google", { method: "POST", body: { credential, label: "extension" } }),
};

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api, setToken } from "../api/client";
import { authAt, markAuthAt, onExtensionMessage, postToExtension } from "./extensionSync";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null); // { id, kind: "guest" | "registered", email }
  const userRef = useRef(null);
  userRef.current = user;

  const refresh = useCallback(
    () =>
      api
        .me()
        .then((u) => {
          setUser(u);
          return u;
        })
        .catch(() => {
          setUser(null);
          return null;
        }),
    []
  );

  // Tell the extension (if installed) who is signed in here, with a one-time code so it can follow.
  const announceSignIn = useCallback(async (u) => {
    if (u?.kind !== "registered") return;
    try {
      const { code } = await api.linkCode();
      postToExtension({ event: "signed-in", code, userId: u.id, at: authAt() });
    } catch {
      /* the extension simply stays as it is */
    }
  }, []);

  // Sign out on this side only (used when the extension tells us to). Doesn't echo back.
  const localSignOut = useCallback(async () => {
    await api.logout().catch(() => {});
    setToken("");
    window.google?.accounts?.id?.disableAutoSelect?.();
    await refresh(); // creates a fresh guest
    window.dispatchEvent(new Event("veril:traces-changed"));
  }, [refresh]);

  useEffect(() => {
    let first = true;
    const load = () =>
      refresh().then((u) => {
        // After the first load, compare notes with the extension (newest sign-in/sign-out wins).
        if (first && u) postToExtension({ event: "hello", userId: u.id, kind: u.kind, at: authAt() });
        first = false;
      });
    load();
    const onChange = () => refresh();
    window.addEventListener("veril:auth-changed", onChange);

    const off = onExtensionMessage(async (m) => {
      const me = userRef.current;
      if (m.event === "ready" && me) {
        postToExtension({ event: "hello", userId: me.id, kind: me.kind, at: authAt() });
      } else if (m.event === "signed-in" && m.code && m.userId !== me?.id) {
        try {
          const res = await api.redeemLinkCode(m.code);
          setToken(res.token);
          markAuthAt(m.at || Date.now());
          await refresh();
          window.dispatchEvent(new Event("veril:traces-changed"));
        } catch {
          /* code expired: ignore */
        }
      } else if (m.event === "signed-out") {
        markAuthAt(m.at || Date.now());
        if (me?.kind === "registered") await localSignOut();
      } else if (m.event === "request-code") {
        announceSignIn(me);
      }
    });
    return () => {
      window.removeEventListener("veril:auth-changed", onChange);
      off();
    };
  }, [refresh, localSignOut, announceSignIn]);

  // A sign-in done here by the user: remember when, then let the extension follow.
  async function adopt(res) {
    setToken(res.token);
    setUser(res.user || null);
    markAuthAt();
    const u = await refresh();
    announceSignIn(u);
  }

  const value = {
    user,
    refresh,
    signIn: async (email, password) => adopt(await api.login(email, password)),
    register: async (name, email, password) => adopt(await api.register(name, email, password)),
    google: async (credential) => adopt(await api.google(credential)),
    // "View in dashboard" from the extension: same account already, nothing to announce.
    redeem: async (code) => {
      const res = await api.redeemLinkCode(code);
      setToken(res.token);
      markAuthAt();
      await refresh();
    },
    signOut: async () => {
      markAuthAt();
      postToExtension({ event: "signed-out", at: authAt() });
      await localSignOut();
    },
    // Every browser and device, including the extension everywhere.
    signOutEverywhere: async () => {
      await api.logoutAll().catch(() => {});
      markAuthAt();
      postToExtension({ event: "signed-out", at: authAt() });
      await localSignOut();
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

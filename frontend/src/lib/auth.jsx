import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, setToken } from "../api/client";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null); // { id, kind: "guest" | "registered", email }

  const refresh = useCallback(() => api.me().then(setUser).catch(() => setUser(null)), []);

  useEffect(() => {
    refresh();
    const onChange = () => refresh();
    window.addEventListener("veril:auth-changed", onChange);
    return () => window.removeEventListener("veril:auth-changed", onChange);
  }, [refresh]);

  async function adopt(res) {
    setToken(res.token);
    setUser(res.user ? { id: res.user.id, kind: res.user.kind, email: res.user.email } : null);
    await refresh();
  }

  const value = {
    user,
    refresh,
    signIn: async (email, password) => adopt(await api.login(email, password)),
    register: async (email, password) => adopt(await api.register(email, password)),
    redeem: async (code) => adopt(await api.redeemLinkCode(code)),
    signOut: async () => {
      await api.logout().catch(() => {});
      setToken("");
      await refresh(); // creates a fresh guest
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

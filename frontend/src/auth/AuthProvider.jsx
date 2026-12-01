import { useCallback, useEffect, useMemo, useState } from "react";
import { AuthContext } from "./authContext.js";
import { createAuthApi } from "./authApi.js";

const API = (import.meta.env.VITE_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
const api = createAuthApi({ base: API });
const RECHECK_MS = 5 * 60 * 1000;

/**
 * Owns the session lifecycle: checks the HttpOnly session cookie on load, again whenever the
 * tab becomes visible and every few minutes (so a logout in another tab or an expired session
 * sends the user back to the Auth Gate), and exposes signedIn() / logout().
 */
export default function AuthProvider({ children }) {
  const [state, setState] = useState({ status: "checking", user: null, notice: "" });

  useEffect(() => {
    let active = true;
    const check = () => {
      api.session().then((data) => {
        if (!active) return;
        if (data.authenticated && data.user) setState({ status: "authenticated", user: data.user, notice: "" });
        else {
          setState((prev) => ({
            status: "anonymous", user: null,
            notice: prev.status === "authenticated" ? "Your session has ended. Please sign in again." : prev.notice,
          }));
        }
      }, (error) => {
        if (!active) return;
        // A network blip must not sign anyone out; it only matters while we have no session yet.
        setState((prev) => (prev.status === "authenticated" ? prev
          : { status: "anonymous", user: null, notice: error.code === "network" ? error.message : "" }));
      });
    };
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    check();
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(check, RECHECK_MS);
    return () => { active = false; document.removeEventListener("visibilitychange", onVisible); clearInterval(timer); };
  }, []);

  const signedIn = useCallback((user) => setState({ status: "authenticated", user, notice: "" }), []);
  const logout = useCallback(async () => {
    try { await api.logout(); } catch { /* the cookie may already be gone; the local state is cleared regardless */ }
    setState({ status: "anonymous", user: null, notice: "You've been signed out." });
  }, []);
  // Used after a password reset: the server has already revoked every session, so just drop the local one.
  const endSession = useCallback(() => setState({ status: "anonymous", user: null, notice: "" }), []);
  const clearNotice = useCallback(() => setState((prev) => (prev.notice ? { ...prev, notice: "" } : prev)), []);

  const value = useMemo(() => ({ ...state, api, signedIn, logout, endSession, clearNotice }), [state, signedIn, logout, endSession, clearNotice]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

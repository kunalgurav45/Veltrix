import { useCallback, useEffect, useMemo, useState } from "react";
import { AuthContext } from "./authContext.js";
import { createAuthApi, resolveAuthBase } from "./authApi.js";

// Same-origin in dev (Vite proxies /auth to the backend) so the HttpOnly cookie is first-party and survives F5.
const API = resolveAuthBase({ authUrl: import.meta.env.VITE_AUTH_API_URL, apiUrl: import.meta.env.VITE_API_URL });
const api = createAuthApi({ base: API });
const RECHECK_MS = 5 * 60 * 1000;
// The first check after a reload may land while the API is restarting (uvicorn --reload): retry briefly
// instead of treating a hiccup as "not signed in".
const INITIAL_RETRY_MS = [500, 1200, 2500, 5000];

/**
 * Owns the session lifecycle: checks the HttpOnly session cookie on load, again whenever the
 * tab becomes visible and every few minutes (so a logout in another tab or an expired session
 * sends the user back to the Auth Gate), and exposes signedIn() / logout().
 */
export default function AuthProvider({ children }) {
  const [state, setState] = useState({ status: "checking", user: null, notice: "" });

  useEffect(() => {
    let active = true;
    let initial = true; // true until the first check has a definite answer
    let attempt = 0;
    let retryTimer = null;
    const check = () => {
      api.session().then((data) => {
        if (!active) return;
        initial = false;
        if (data.authenticated && data.user) setState({ status: "authenticated", user: data.user, notice: "" });
        else {
          setState((prev) => ({
            status: "anonymous", user: null,
            notice: prev.status === "authenticated" ? "Your session has ended. Please sign in again." : prev.notice,
          }));
        }
      }, (error) => {
        if (!active) return;
        const transient = error.code === "network" || error.status >= 500;
        if (initial && transient && attempt < INITIAL_RETRY_MS.length) {
          retryTimer = setTimeout(check, INITIAL_RETRY_MS[attempt++]);
          return;
        }
        initial = false;
        // A network blip must not sign anyone out; it only matters while we have no session yet.
        setState((prev) => (prev.status === "authenticated" ? prev
          : { status: "anonymous", user: null, notice: error.code === "network" ? error.message : "" }));
      });
    };
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    check();
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(check, RECHECK_MS);
    return () => { active = false; clearTimeout(retryTimer); document.removeEventListener("visibilitychange", onVisible); clearInterval(timer); };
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

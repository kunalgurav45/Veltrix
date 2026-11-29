import { createContext, useContext } from "react";

export const AuthContext = createContext(null);

/** Session state + actions. Returns null outside <AuthProvider> so optional UI can opt out. */
export function useAuth() {
  return useContext(AuthContext);
}

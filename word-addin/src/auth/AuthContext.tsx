/** A completed dialog login and all panes share one account lifecycle. */
import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { getSession, logout, subscribeToSession, type AuthSession } from "@/taskpane/auth";
export interface AuthContextValue {
  session: AuthSession | null;
  user: AuthSession["user"] | null;
  isAuthenticated: boolean;
  captureInitialSelection: boolean;
  notice?: string;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSessionState] = useState<AuthSession | null>(() => getSession());

  // Word keeps its highlight when the keyed pane below is remounted.
  // Remember only the first login id, never document text or credentials.
  const [firstLogin, setFirstLogin] = useState(session?.loginId);
  const [notice, setNotice] = useState<string>();
  useEffect(
    () =>
      subscribeToSession((message) => {
        setNotice(message);
        const next = getSession();
        setFirstLogin((id) => id ?? next?.loginId);
        setSessionState(next);
      }),
    []
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      isAuthenticated: session !== null,
      captureInitialSelection: session?.loginId === firstLogin,
      notice,
      logout,
    }),
    [session, notice, firstLogin]
  );

  return (
    <AuthContext.Provider key={session?.loginId} value={value}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth() must be called within an <AuthProvider>.");
  }
  return ctx;
}

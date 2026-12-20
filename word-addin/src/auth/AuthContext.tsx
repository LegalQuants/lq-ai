/** Inline login and the persisted session share one account lifecycle. */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  getSession,
  logout,
  storeSession,
  subscribeToSession,
  type AuthSession,
} from "@/taskpane/auth";
import { sessionRevision } from "@/store";
import { loginApiV1AuthLoginPost } from "@/generated/sdk.gen";

/** Tags which task-pane surface initiated the login call. Not yet part of
 *  the wire request — `LoginRequest` is `{email, password}` only per the
 *  OpenAPI sketch — kept so callers (task pane vs. the ribbon-command
 *  surface, if that ever needs its own sign-in) are future-distinguishable
 *  without a signature change. */
export type ClientContext = "taskpane" | "commands";

export interface AuthContextValue {
  session: AuthSession | null;
  user: AuthSession["user"] | null;
  isAuthenticated: boolean;
  login: (email: string, password: string, clientContext?: ClientContext) => Promise<AuthSession>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSessionState] = useState<AuthSession | null>(() => getSession());

  useEffect(() => subscribeToSession(() => setSessionState(getSession())), []);

  const login = useCallback(
    async (
      email: string,
      password: string,
      _clientContext: ClientContext = "taskpane"
    ): Promise<AuthSession> => {
      const revision = sessionRevision();
      const { data, error, response } = await loginApiV1AuthLoginPost({
        body: { email, password },
      });

      if (response?.status === 423) {
        // MfaChallenge per the OpenAPI sketch — the add-in doesn't have an
        // MFA-code entry step yet, so surface a clear message rather than
        // a raw 423.
        throw new Error(
          "This account requires MFA. MFA sign-in isn't supported in the Word add-in yet — use the LQ.AI web app."
        );
      }
      if (response?.status === 401) {
        throw new Error("Incorrect email or password.");
      }
      if (error || !data) {
        throw new Error(`Sign-in failed (${response?.status ?? "unknown"}).`);
      }

      if (revision !== sessionRevision()) throw new Error("The sign-in session changed.");
      return storeSession(data);
    },
    []
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      isAuthenticated: session !== null,
      login,
      logout,
    }),
    [session, login]
  );

  return (
    <AuthContext.Provider key={session?.user.id} value={value}>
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

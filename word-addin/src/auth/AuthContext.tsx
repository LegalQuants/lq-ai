/** Inline login and the persisted session share one account lifecycle. */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  getSession,
  logout,
  storeSession,
  subscribeToSession,
  withSessionLock,
  type AuthSession,
} from "@/taskpane/auth";
import { sessionRevision } from "@/store";
import { loginApiV1AuthLoginPost, mfaVerifyApiV1AuthMfaVerifyPost } from "@/generated/sdk.gen";
import type { LoginResponse, MfaChallenge } from "@/generated/types.gen";

export type PendingMfa = {
  methods: string[];
  verify: (code: string) => Promise<AuthSession>;
};

// Both endpoints return the same LoginResponse. Only a completed login can create a session.
function completeLogin(data: LoginResponse | undefined, revision: number): Promise<AuthSession> {
  if (revision !== sessionRevision()) throw new Error("The sign-in session changed.");
  if (!data?.access_token || !data.user?.id || !Number.isFinite(data.expires_in)) {
    throw new Error("The server did not return a valid session. Please sign in again.");
  }
  return withSessionLock(() => {
    if (revision !== sessionRevision() || getSession())
      throw new Error("The sign-in session changed.");
    return storeSession(data);
  });
}

function pendingMfa(body: unknown, revision: number): PendingMfa {
  const challenge = body as Partial<MfaChallenge> | null;
  const token = challenge?.mfa_token;
  const methods = challenge?.methods;
  if (
    typeof token !== "string" ||
    !token.trim() ||
    !Array.isArray(methods) ||
    !methods.some((method) => method === "totp" || method === "recovery_code")
  ) {
    throw new Error("This verification request is unsupported. Contact your LQ.AI administrator.");
  }

  // The pane drops this callback (and the challenge token) on cancel or unmount.
  return {
    methods,
    async verify(code) {
      if (revision !== sessionRevision()) throw new Error("The sign-in session changed.");
      const { data, error, response } = await mfaVerifyApiV1AuthMfaVerifyPost({
        body: { mfa_token: token, code: code.trim() },
      });
      if (response?.status === 401) {
        throw new Error("The code was incorrect or the request expired. Retry or start over.");
      }
      if (response?.status !== 200 || error) {
        throw new Error("Could not verify the code. Please try again.");
      }
      return completeLogin(data, revision);
    },
  };
}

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
  captureInitialSelection: boolean;
  notice?: string;
  login: (
    email: string,
    password: string,
    clientContext?: ClientContext
  ) => Promise<AuthSession | PendingMfa>;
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

  const login = useCallback(
    async (
      email: string,
      password: string,
      _clientContext: ClientContext = "taskpane"
    ): Promise<AuthSession | PendingMfa> => {
      const revision = sessionRevision();
      const { data, error, response } = await loginApiV1AuthLoginPost({
        body: { email, password },
      });

      if (response?.status === 423) return pendingMfa(error, revision);
      if (response?.status === 401) {
        throw new Error("Incorrect email or password.");
      }
      if (response?.status !== 200 || error) {
        throw new Error(`Sign-in failed (${response?.status ?? "unknown"}).`);
      }

      return completeLogin(data, revision);
    },
    []
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      isAuthenticated: session !== null,
      captureInitialSelection: session?.loginId === firstLogin,
      notice,
      login,
      logout,
    }),
    [session, login, notice, firstLogin]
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

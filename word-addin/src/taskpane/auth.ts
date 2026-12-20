/**
 * Auth state + API helpers for the Word add-in (M3-B2).
 *
 * The task pane signs in against the deployment's own auth API. A failed
 * refresh expires the local session and returns the pane to sign-in.
 *
 * Token storage: localStorage (cross-document, cross-session per browser
 * profile) rather than `Office.context.document.settings`, which would
 * tie the auth to a specific Word document. A user signs into the add-in
 * once and the session persists across documents in the same Word
 * client + browser profile.
 *
 * Refresh: on 401, attempts a single refresh via
 * ``POST /api/v1/auth/refresh``; if that fails, drops the session and
 * surfaces a re-auth prompt. Concurrent refreshes coalesce around a
 * single in-flight promise so an admin dashboard's burst of parallel
 * API calls doesn't trigger N refresh attempts.
 *
 * No add-in-scoped JWT exchange (no ``aud: word-addin`` claim) for v0.3.0.
 * The add-in uses the same bearer token shape as the web app. A future
 * DE may add per-client audience scoping if endpoint-level revocation
 * becomes load-bearing.
 *
 * Network calls go through the generated client (`@/generated`, see
 * `openapi-ts.config.ts`) rather than raw `fetch` — `client.setConfig()`
 * below overrides its codegen-time `baseUrl` (whatever `LQ_AI_OPENAPI_URL`
 * was at generation time) with the actual runtime deployment origin.
 * `LoginResponseWire`/`TokenRefreshResponseWire` stay hand-declared
 * (rather than importing the generated `LoginResponse`/`TokenResponse`
 * directly) because `token_type`/`role` are loosened from the backend's
 * literal types to plain `string` here — neither field is read anywhere
 * in this codebase, so the stricter literal typing bought nothing and
 * only got in the way of accepting the generated response shapes
 * without a cast.
 */
import { resetSessionState, sessionRevision } from "@/store";
import { client } from "@/generated/client.gen";
import { refreshApiV1AuthRefreshPost, logoutApiV1AuthLogoutPost } from "@/generated/sdk.gen";

export type UserRole = "admin" | "member";

export interface AuthUser {
  id: string;
  email: string;
  display_name?: string | null;
  is_admin: boolean;
  role?: string;
  mfa_enabled: boolean;
  must_change_password?: boolean;
}

export interface AuthSession {
  access_token: string;
  refresh_token: string | null;
  expires_at: number; // epoch milliseconds; derived from expires_in at storage time
  user: AuthUser;
}

export interface LoginResponseWire {
  access_token: string;
  token_type?: string;
  expires_in: number;
  refresh_token?: string;
  user: AuthUser;
}

export interface TokenRefreshResponseWire {
  access_token: string;
  refresh_token: string;
  token_type?: string;
  expires_in: number;
}

const STORAGE_KEY = "lq-ai-word-addin-session";

/** Deployment origin the task pane was loaded from. The manifest serves
 *  ``{deployment_origin}/word-addin/taskpane.html`` so this resolves to
 *  the LQ.AI deployment URL at runtime. */
export function deploymentOrigin(): string {
  return window.location.origin;
}

client.setConfig({ baseUrl: deploymentOrigin() });

// The generated client has no built-in equivalent to `authenticatedFetch`
// below — nothing attaches a bearer token to its requests otherwise, so
// every generated-client call (skillClient.get(), modelClient.get(), ...)
// would silently 401 against any authenticated endpoint. This interceptor
// is the fix: attach the current session's token to every outgoing
// request that has one. Safe for the pre-login calls too (login, the
// version handshake, refresh) — those endpoints don't require auth
// (`security: null` in the OpenAPI spec), so attaching a token when no
// session exists yet, or a stale one during refresh, is a no-op either
// way.
//
// NOTE: this does not retry on 401 the way `authenticatedFetch` does —
// see word-addin/AGENTS.md, "Wiring every call needs". A
// generated-client call that 401s because the access token expired
// returns `error` to the caller rather than transparently refreshing
// and retrying; callers currently just surface that as a notification.
client.interceptors.request.use((request) => {
  const session = getSession();
  if (session && !request.headers.has("Authorization")) {
    request.headers.set("Authorization", `Bearer ${session.access_token}`);
  }
  return request;
});

/** Read the persisted session from localStorage. Returns null when no
 *  session is present, when it's malformed, or when it has expired and
 *  has no refresh token to recover. The expiry check is best-effort —
 *  the backend remains the authority and will 401 if we're wrong. */
export function getSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (
      typeof parsed.access_token !== "string" ||
      typeof parsed.expires_at !== "number" ||
      typeof parsed.user !== "object" ||
      parsed.user === null ||
      parsed.user.must_change_password
    ) {
      // Do not reopen a malformed session or one awaiting a password change.
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Persist a session payload. Computes `expires_at` from the wire
 *  `expires_in` (seconds) so the local store doesn't drift with clock
 *  skew between server response time and read time. */
export function storeSession(login: LoginResponseWire): AuthSession {
  if (login.user.must_change_password) {
    throw new Error("Change your password in the LQ.AI web app, then sign in to Word again.");
  }
  const session: AuthSession = {
    access_token: login.access_token,
    refresh_token: login.refresh_token ?? null,
    expires_at: Date.now() + login.expires_in * 1000,
    user: login.user,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  sessionChanged();
  return session;
}

/** Update the access + refresh tokens after a successful refresh call,
 *  preserving the cached user record. */
export function updateTokens(session: AuthSession, refresh: TokenRefreshResponseWire): AuthSession {
  const updated: AuthSession = {
    ...session,
    access_token: refresh.access_token,
    refresh_token: refresh.refresh_token,
    expires_at: Date.now() + refresh.expires_in * 1000,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  return updated;
}

/** Drop the persisted session. Safe to call repeatedly; tolerant of
 *  the case where localStorage has already been cleared by another tab. */
export function clearSession(notice?: string): void {
  localStorage.removeItem(STORAGE_KEY);
  sessionChanged(notice);
}

// A refresh keeps the same account. Only sign-in, sign-out or expiry replaces it.
type SessionListener = (notice?: string) => void;
const listeners = new Set<SessionListener>();
function sessionChanged(notice?: string): void {
  refreshInFlight = null;
  resetSessionState();
  for (const listener of listeners) listener(notice);
}

export function subscribeToSession(listener: SessionListener): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    if (event.oldValue && event.newValue) {
      try {
        if (JSON.parse(event.oldValue).user.id === getSession()?.user.id) return;
      } catch {
        // Discard any state associated with an unreadable session.
      }
    }
    sessionChanged();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Refresh-coalescing handle — populated by `refreshAccessToken` while
 *  a refresh is in flight so concurrent callers share the result. */
let refreshInFlight: Promise<AuthSession | null> | null = null;

/** A late refresh must never restore a session after logout or replace a new one. */
async function runRefresh(): Promise<AuthSession | null> {
  const session = getSession();
  if (!session || !session.refresh_token) {
    clearSession();
    return null;
  }
  // The generated client never throws by default (throwOnError: false) —
  // network failures land in `error`/`data: undefined` just like a 4xx,
  // so this one check covers both cases the old try/catch + `!res.ok`
  // handled separately.
  const revision = sessionRevision();
  const { data, error } = await refreshApiV1AuthRefreshPost({
    body: { refresh_token: session.refresh_token },
  });
  if (revision !== sessionRevision()) return null;
  if (error || !data) {
    clearSession();
    return null;
  }
  return updateTokens(session, data);
}

/** Attempt a single refresh. Returns the new session, or null on failure
 *  (in which case the local session has been cleared). Coalesces parallel
 *  callers around one network request. */
export function refreshAccessToken(): Promise<AuthSession | null> {
  if (refreshInFlight) return refreshInFlight;

  const pending = runRefresh().finally(() => {
    if (refreshInFlight === pending) refreshInFlight = null;
  });
  refreshInFlight = pending;
  return pending;
}

/** Fetch wrapper that attaches the bearer token + handles 401-refresh-
 *  retry. Returns the raw Response so callers can inspect status, headers,
 *  and body shape as they see fit. */
export async function authenticatedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const session = getSession();
  if (!session) {
    return new Response(null, { status: 401, statusText: "No session" });
  }

  const url = path.startsWith("http")
    ? path
    : `${deploymentOrigin()}/api/v1${path.startsWith("/") ? "" : "/"}${path}`;

  const headers = new Headers(init.headers ?? {});
  headers.set("Authorization", `Bearer ${session.access_token}`);

  const revision = sessionRevision();
  let res = await fetch(url, { ...init, headers });
  if (res.status !== 401 || revision !== sessionRevision()) return res;

  const refreshed = await refreshAccessToken();
  if (!refreshed || revision !== sessionRevision()) return res; // returns the original 401

  headers.set("Authorization", `Bearer ${refreshed.access_token}`);
  res = await fetch(url, { ...init, headers });
  return res;
}

/** Clear local state immediately, then revoke the captured session on the server. */
export async function logout(): Promise<void> {
  const session = getSession();
  clearSession();
  if (session) {
    await logoutApiV1AuthLogoutPost({
      headers: { Authorization: `Bearer ${session.access_token}` },
    });
  }
}

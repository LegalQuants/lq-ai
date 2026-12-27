/**
 * One persisted login per origin, shared by Word panes. A login ID survives
 * token rotation, but never a new sign-in, even for the same user.
 */
import { resetSessionState, sessionRevision } from "@/store";
import { client } from "@/generated/client.gen";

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
  loginId: string;
  logout_token: string;
  access_token: string;
  refresh_token: string | null;
  expires_at: number; // epoch milliseconds from request start plus expires_in
  user: AuthUser;
}

export interface LoginResponseWire {
  logout_token: string;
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

declare const __WORD_LQ_API_PATH__: string;

const publicPaths = new Set([
  "/word-addin/auth/exchange",
  "/word-addin/auth/logout",
  "/word-addin/auth/refresh",
  "/word-addin/version",
]);

// Generated URLs include the backend's internal mount. Manual calls pass a suffix.
export const apiBase = () =>
  typeof __WORD_LQ_API_PATH__ === "string" ? __WORD_LQ_API_PATH__ : "/api/v1";
function apiUrl(suffix: string): URL {
  const base = apiBase();
  if (
    !/^\/(?:[A-Za-z0-9_-]+\/)*v1$/.test(base) ||
    !/^\/(?!\/)/.test(suffix) ||
    suffix.includes("\\")
  ) {
    throw new Error("Invalid LQ.AI API path");
  }
  const url = new URL(base + suffix, deploymentOrigin());
  if (url.origin !== deploymentOrigin() || !url.pathname.startsWith(base + "/")) {
    throw new Error("Invalid LQ.AI request destination");
  }
  return url;
}

client.setConfig({ baseUrl: deploymentOrigin() });

// Only authenticatedFetch retries. A protected SDK response is terminal on its
// first 401. Bind it to the actual request, never a login read after the response.
const sdkAttempts = new WeakMap<Request, { session: AuthSession; revision: number }>();

function suspendAccess(session: AuthSession, revision: number) {
  if (revision === sessionRevision() && sameTokens(session, getSession())) resetSessionState();
}

client.interceptors.response.use((response, request) => {
  const attempt = sdkAttempts.get(request);
  if (response.status === 401 && attempt) suspendAccess(attempt.session, attempt.revision);
  return response;
});

client.interceptors.request.use(async (request, options) => {
  const source = new URL(request.url);
  if (source.origin !== deploymentOrigin() || !source.pathname.startsWith("/api/v1/")) {
    throw new Error("Unexpected generated API route");
  }
  const suffix = source.pathname.slice("/api/v1".length);
  if (suffix.startsWith("/auth/")) throw new Error("Use the LQ.AI sign-in dialog.");
  const url = apiUrl(suffix + source.search);
  const headers = new Headers(request.headers);
  const session = sessionForPane();
  const revision = sessionRevision();
  const attach = !!session && !headers.has("Authorization");
  if (publicPaths.has(suffix) || !options.security?.some((rule) => rule.scheme === "bearer")) {
    headers.delete("Authorization");
  } else if (attach) {
    headers.set("Authorization", `Bearer ${session.access_token}`);
  }
  // The active SDK calls use JSON. Avoid forwarding a request stream
  // between WebViews with different support for streaming uploads.
  const body =
    request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
  const routed = new Request(url.href, {
    method: request.method,
    headers,
    body,
    signal: request.signal,
    credentials: "omit",
    cache: request.cache,
    redirect: "error",
  });
  if (attach && headers.has("Authorization")) sdkAttempts.set(routed, { session, revision });
  return routed;
});

/** Keep these requests out of the application login and bearer interceptors. */
export function wordAuth(
  action: "exchange" | "refresh" | "logout",
  body: object,
  signal?: AbortSignal
) {
  return fetch(
    new Request(apiUrl("/word-addin/auth/" + action).href, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      body: JSON.stringify(body),
      signal,
    })
  );
}

function wordTokens(data: TokenRefreshResponseWire | LoginResponseWire | AuthSession) {
  return (
    typeof data?.access_token === "string" &&
    /^lqw_[\w-]{43}$/.test(data.access_token) &&
    typeof data.refresh_token === "string" &&
    /^lqr_[\w-]{43}$/.test(data.refresh_token)
  );
}

export async function revokeWord(token: string): Promise<void> {
  if (!/^lqx_[\w-]{43}$/.test(token)) return;
  await wordAuth("logout", { logout_token: token }).catch(() => undefined);
}

/** A valid login may still need a token refresh. */
export function getSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (
      !parsed?.loginId ||
      typeof parsed.loginId !== "string" ||
      !wordTokens(parsed) ||
      !/^lqx_[\w-]{43}$/.test(parsed.logout_token) ||
      !parsed.user?.id ||
      typeof parsed.user.id !== "string" ||
      !Number.isSafeInteger(parsed.expires_at) ||
      typeof parsed.user !== "object" ||
      parsed.user === null ||
      parsed.user.must_change_password
    ) {
      // Do not reopen a malformed session or one awaiting a password change.
      if (localStorage.getItem(STORAGE_KEY) === raw) localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Start the local deadline at the request, so time spent in transit or
 * waiting for a storage lock cannot extend the server's advertised lifetime. */
export function storeSession(login: LoginResponseWire, requestedAt = Date.now()): AuthSession {
  if (login.user.must_change_password) {
    throw new Error("Change your password in the LQ.AI web app, then sign in to Word again.");
  }
  if (
    !wordTokens(login) ||
    !/^lqx_[\w-]{43}$/.test(login.logout_token) ||
    !Number.isFinite(login.expires_in) ||
    login.expires_in <= 0 ||
    typeof login.user?.id !== "string" ||
    !login.user.id ||
    typeof login.user.email !== "string"
  ) {
    throw new Error("Invalid Word session.");
  }
  const { id, email, display_name, is_admin, role, mfa_enabled } = login.user;
  const session: AuthSession = {
    logout_token: login.logout_token,
    loginId: crypto.randomUUID(),
    access_token: login.access_token,
    refresh_token: login.refresh_token ?? null,
    expires_at: requestedAt + login.expires_in * 1000,
    user: { id, email, display_name, is_admin, role, mfa_enabled },
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  sessionChanged();
  return session;
}

export function sameLogin(a: AuthSession | null, b: AuthSession | null): boolean {
  return a?.loginId === b?.loginId && a?.user.id === b?.user.id;
}

export function sameTokens(a: AuthSession, b: AuthSession | null): boolean {
  return (
    sameLogin(a, b) && a.refresh_token === b?.refresh_token && a.access_token === b.access_token
  );
}

// Keep the short storage transaction separate from the network lock so logout
// and replacement never have to wait for a slow token endpoint.
export function withSessionLock<T>(change: () => T): Promise<T> {
  return navigator.locks ? navigator.locks.request(STORAGE_KEY, change) : Promise.resolve(change());
}

export function updateTokens(
  session: AuthSession,
  refresh: TokenRefreshResponseWire,
  requestedAt = Date.now()
): AuthSession {
  if (!sameTokens(session, getSession())) throw new Error("The sign-in session changed.");
  if (!wordTokens(refresh) || !Number.isFinite(refresh.expires_in) || refresh.expires_in <= 0)
    throw new Error("Invalid Word session.");
  const updated: AuthSession = {
    ...session,
    access_token: refresh.access_token,
    refresh_token: refresh.refresh_token,
    expires_at: requestedAt + refresh.expires_in * 1000,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  notifyRotation(updated);
  return updated;
}

export function clearSession(notice?: string): void {
  localStorage.removeItem(STORAGE_KEY);
  sessionChanged(notice);
}

type SessionListener = (notice?: string) => void;
const listeners = new Set<SessionListener>();
let observed = getSession();

function sessionChanged(notice?: string): void {
  observed = getSession();
  refreshInFlight = null;
  resetSessionState();
  for (const listener of listeners) listener(notice);
}

function notifyRotation(session: AuthSession): void {
  observed = session;
  for (const listener of listeners) listener();
}

// Storage events can arrive after a click or a 401. Never borrow another
// login's credentials for work started in the still-mounted pane.
function sessionForPane(): AuthSession | null {
  const current = getSession();
  if (listeners.size && !sameLogin(observed, current)) return null;
  return current;
}

function onStorage(event: StorageEvent): void {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  const current = getSession();
  if (!sameLogin(observed, current)) sessionChanged();
  else if (current && !sameTokens(current, observed)) notifyRotation(current);
}

export function subscribeToSession(listener: SessionListener): () => void {
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  const current = getSession();
  if (!sameLogin(current, observed)) sessionChanged();
  else if (current && !sameTokens(current, observed)) notifyRotation(current);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener("storage", onStorage);
  };
}

let refreshInFlight: { session: AuthSession; result: Promise<AuthSession | null> } | null = null;

async function runRefresh(session: AuthSession): Promise<AuthSession | null> {
  const current = getSession();
  if (!sameLogin(session, current)) return null;
  if (!sameTokens(session, current)) return current;

  // Without cross-pane locking, request sign-in instead of racing another
  // pane to redeem the same single-use refresh token.
  if (!session.refresh_token || !navigator.locks) {
    return withSessionLock(() => {
      if (sameTokens(session, getSession())) clearSession("Your session expired. Sign in again.");
      return null;
    });
  }

  const requestedAt = Date.now();
  const response = await wordAuth("refresh", { refresh_token: session.refresh_token }).catch(
    () => null
  );
  if (!response) return null;
  const data: TokenRefreshResponseWire | null = response.ok ? await response.json() : null;
  return withSessionLock(() => {
    const latest = getSession();
    if (!sameLogin(session, latest)) return null;
    if (!sameTokens(session, latest)) return latest;
    if (!data?.access_token || !data.refresh_token || !Number.isFinite(data.expires_in)) {
      // Allow retry after a network failure or a server outage.
      if (response?.status === 401 || response?.status === 403) clearSession();
      return null;
    }
    return updateTokens(session, data, requestedAt);
  });
}

export function refreshAccessToken(session = sessionForPane()): Promise<AuthSession | null> {
  if (!session) return Promise.resolve(null);
  if (refreshInFlight && sameTokens(refreshInFlight.session, session))
    return refreshInFlight.result;
  const pending = navigator.locks
    ? navigator.locks.request(STORAGE_KEY + ":refresh:" + session.loginId, () =>
        runRefresh(session)
      )
    : runRefresh(session);
  const result = Promise.resolve(pending).finally(() => {
    if (refreshInFlight?.result === result) refreshInFlight = null;
  });
  refreshInFlight = { session, result };
  return result;
}

/** Local to one attempt. Never copy this check into the wire request. */
export type AuthenticatedRequestInit = RequestInit & { checkAccess?: () => void };

/** Never replay a request across login boundaries. Reuse a sibling pane's
 * rotation if it won the race before this request returned 401. */
export async function authenticatedFetch(
  path: string,
  { checkAccess, ...init }: AuthenticatedRequestInit = {},
  onAttempt?: (session: AuthSession) => void
): Promise<Response> {
  const session = sessionForPane();
  if (!session) return new Response(null, { status: 401, statusText: "No session" });
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(path)) throw new Error("Expected an API path");
  const url = apiUrl(path.startsWith("/") ? path : "/" + path);
  if (
    url.pathname.startsWith(apiBase() + "/auth/") ||
    publicPaths.has(url.pathname.slice(apiBase().length))
  ) {
    throw new Error("Expected a protected API path");
  }
  const revision = sessionRevision();
  const documentTurn = url.pathname === apiBase() + "/word-addin/document-edits";
  const send = (credentials: AuthSession) => {
    if (documentTurn && Date.now() >= credentials.expires_at)
      throw new Error("Document access expired. Verify access and send again.");
    onAttempt?.(credentials);
    const headers = new Headers(init.headers);
    headers.set("Authorization", "Bearer " + credentials.access_token);
    // Serialization can itself outlast the originating pane's access.
    checkAccess?.();
    return fetch(url.href, { ...init, headers, redirect: "error", credentials: "omit" });
  };
  const res = await send(session);
  checkAccess?.();
  if (res.status !== 401 || revision !== sessionRevision()) return res;

  // An unavailable refresh endpoint leaves the credentials available for a
  // protected retry. Neither this request nor a token rotation can grant access.
  const refreshed = init.signal?.aborted
    ? null
    : await refreshAccessToken(session).catch(() => null);
  checkAccess?.();
  if (!refreshed) {
    suspendAccess(session, revision);
    return res;
  }
  if (
    revision !== sessionRevision() ||
    init.signal?.aborted ||
    !sameLogin(session, refreshed) ||
    !sameTokens(refreshed, getSession())
  )
    return res;
  // A turn whose access lapsed while waiting must be submitted again by the user.
  if (documentTurn && Date.now() >= session.expires_at) return res;
  const retry = await send(refreshed);
  checkAccess?.();
  if (retry.status === 401) suspendAccess(refreshed, revision);
  return retry;
}

/** Revoke only the account the user saw when they clicked Sign out. */
export async function logout(): Promise<void> {
  const session = sessionForPane();
  if (!session) return;
  const captured = await withSessionLock(() => {
    const current = getSession();
    if (!sameLogin(session, current)) return null;
    clearSession();
    return current;
  });
  if (captured) await revokeWord(captured.logout_token);
}

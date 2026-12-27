/**
 * Thin typed-JSON wrapper over `authenticatedFetch` (../taskpane/auth.ts).
 *
 * `authenticatedFetch` already handles bearer-token attachment, the
 * configured API path and coordinated 401 refresh and retry. It
 * returns the raw `Response`. This module is additive to it (not a
 * replacement): every call site under `services/*Client.ts` would
 * otherwise duplicate `if (!res.ok) throw ...` / `res.json()` / typing.
 *
 * Handle only explicit account restrictions from this deployment.
 */
import {
  type AuthenticatedRequestInit,
  authenticatedFetch,
  clearSession,
  getSession,
  sameLogin,
  sameTokens,
  withSessionLock,
} from "@/taskpane/auth";
import { sessionRevision } from "@/store";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** Normalizes FastAPI's `{"detail": ...}` error envelope. `detail` may be
 *  a plain string, a structured `{code, message}` object, or (on 422) a
 *  Pydantic validation array — only the string/object shapes are common
 *  on the endpoints this client calls, so the array case falls back to
 *  the generic message below rather than being parsed in detail. */
function messageFor(body: unknown, status: number): { code: string; message: string } {
  const envelope = body as { detail?: unknown; error?: unknown } | null;
  const detail = envelope?.error ?? envelope?.detail;
  if (typeof detail === "string") {
    return { code: "error", message: detail };
  }
  if (detail && typeof detail === "object") {
    const d = detail as { code?: string; message?: string };
    return {
      code: typeof d.code === "string" ? d.code : "error",
      message: typeof d.message === "string" ? d.message : `Request failed (${status})`,
    };
  }
  return { code: "error", message: `Request failed (${status})` };
}

export async function apiRequest<T>(
  path: string,
  init?: AuthenticatedRequestInit,
  onVerified?: (expiresAt: number) => void
): Promise<T> {
  const revision = sessionRevision();
  // Bind account restrictions to the credentials actually used, including a 401 replay.
  let session = getSession();
  const res = await authenticatedFetch(path, init, (current) => {
    session = current;
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const { code, message } = messageFor(body, res.status);
    // Password login can issue a limited session before mandatory MFA enrollment.
    // A response from an earlier account must never terminate the current session.
    const denied = session;
    if (res.status === 403 && denied) {
      await withSessionLock(() => {
        if (revision !== sessionRevision() || !sameTokens(denied, getSession())) return;
        if (code === "mfa_enrollment_required") {
          clearSession("Set up MFA in LQ.AI account settings, then sign in to Word again.");
        } else if (code === "password_change_required") {
          clearSession("Change your password in the LQ.AI web app, then sign in to Word again.");
        }
      });
    }
    throw new ApiError(res.status, code, message);
  }
  const result = res.status === 204 ? undefined : await res.json();
  if (revision !== sessionRevision() || !sameLogin(session, getSession())) {
    throw new ApiError(401, "session_changed", "The sign-in session changed.");
  }
  // Use the credentials actually accepted, even when a sibling rotated while
  // parsing this response. A newer token alone cannot extend this check.
  if (session) onVerified?.(session.expires_at);
  return result as T;
}

/** Returns the raw streaming `Response` for the caller to pipe into
 *  `../lib/chat.ts`'s `consumeMessageStream`. Only the pre-stream
 *  failure case (a non-2xx status before any bytes arrive) is normalized
 *  here — mid-stream failures arrive as an `error` SSE frame instead. */
export async function apiStreamRequest(path: string, init?: RequestInit): Promise<Response> {
  const res = await authenticatedFetch(path, {
    ...init,
    headers: { ...init?.headers, Accept: "text/event-stream" },
  });
  if (!res.ok) {
    throw new ApiError(res.status, "stream_failed", `Stream request failed (${res.status})`);
  }
  return res;
}

/**
 * Tests for `src/taskpane/auth.ts`.
 *
 * Exercises token storage round-tripping, refresh coalescing, and the
 * `authenticatedFetch` 401-refresh-retry path. Office.js is not loaded
 * — the module under test only uses `window.location.origin` and
 * `fetch`, both of which jsdom provides.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/services/apiClient";
import {
  store,
  selectedSkillNamesAtom,
  skillInputDefsAtom,
  skillInputValuesAtom,
  modelsAtom,
  skillsAtom,
  textSizeAtom,
  selectedModelIdAtom,
} from "@/store";
import {
  authenticatedFetch,
  clearSession,
  getSession,
  logout,
  refreshAccessToken,
  storeSession,
  updateTokens,
  subscribeToSession,
  type LoginResponseWire,
  type TokenRefreshResponseWire,
} from "@/taskpane/auth";
// Deliberately the *real* generated function, not mocked — this is the
// module-load-registered `client.interceptors.request.use(...)` in
// taskpane/auth.ts under test, not skillClient.ts itself. Every
// services/*Client.ts test mocks @/generated/sdk.gen entirely, so none
// of them would have caught a regression here — this file is the one
// place that exercises the real client → interceptor → fetch pipeline.
import { getVersionApiV1WordAddinVersionGet, listSkillsApiV1SkillsGet } from "@/generated/sdk.gen";

// jsdom has no Web Locks. Queue callers per name just as independent panes do.
beforeEach(() => {
  const locks = new Map<string, Promise<unknown>>();
  vi.stubGlobal("navigator", {
    locks: {
      request: (name: string, work: () => unknown) => {
        const next = (locks.get(name) ?? Promise.resolve()).then(work);
        locks.set(
          name,
          next.catch(() => undefined)
        );
        return next;
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const access = (label: string) => "lqw_" + label.padEnd(43, "_");
const refreshToken = (label: string) => "lqr_" + label.padEnd(43, "_");
const LOGIN_FIXTURE: LoginResponseWire = {
  logout_token: "lqx_" + "1".repeat(43),
  access_token: access("access-1"),
  token_type: "Bearer",
  expires_in: 3600,
  refresh_token: refreshToken("refresh-1"),
  user: {
    id: "11111111-1111-1111-1111-111111111111",
    email: "alice@example.com",
    display_name: "Alice",
    is_admin: false,
    role: "member",
    mfa_enabled: false,
    must_change_password: false,
  },
};

describe.each(["/api/v1", "/lq/api/v1", "/lq-ai-api/v1"])("API mount %s", (base) => {
  beforeEach(() => {
    vi.stubGlobal("__WORD_LQ_API_PATH__", base);
    localStorage.clear();
    storeSession(LOGIN_FIXTURE);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("checks compatibility on the public mount without attaching a stored token", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({}));
    await getVersionApiV1WordAddinVersionGet();
    const request = fetchSpy.mock.calls[0][0] as Request;
    expect(request.url).toBe(window.location.origin + base + "/word-addin/version");
    expect(request.headers.has("Authorization")).toBe(false);
  });

  it("routes SDK and manual document requests to the same deployment", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(Response.json({}));
    await listSkillsApiV1SkillsGet();
    await authenticatedFetch("/word-addin/document-edits", { method: "POST", body: "{}" });
    const request = fetchSpy.mock.calls[0][0] as Request;
    expect(request.url).toBe(window.location.origin + base + "/skills");
    expect(request.headers.get("Authorization")).toBe("Bearer " + access("access-1"));
    expect(fetchSpy.mock.calls[1][0]).toBe(
      window.location.origin + base + "/word-addin/document-edits"
    );
    expect(fetchSpy.mock.calls[1][1]?.redirect).toBe("error");
  });

  it("sends refresh without a bearer and revokes the captured session on the same mount", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({
          access_token: access("next"),
          refresh_token: refreshToken("r2"),
          expires_in: 600,
        })
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await refreshAccessToken();
    await logout();
    const refresh = fetchSpy.mock.calls[0][0] as Request;
    const revoke = fetchSpy.mock.calls[1][0] as Request;
    expect(refresh.url).toBe(window.location.origin + base + "/word-addin/auth/refresh");
    expect(refresh.headers.has("Authorization")).toBe(false);
    expect(revoke.url).toBe(window.location.origin + base + "/word-addin/auth/logout");
    expect(revoke.headers.has("Authorization")).toBe(false);
    expect(await revoke.json()).toEqual({ logout_token: LOGIN_FIXTURE.logout_token });
  });

  it("refuses destinations outside the configured API path before fetch", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    for (const path of [
      "https://example.invalid",
      "//example.invalid",
      "/../other",
      "/auth/login",
      "/word-addin/auth/refresh",
    ]) {
      await expect(authenticatedFetch(path)).rejects.toThrow();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("session storage helpers", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-21T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("requires a password change in the web app before opening a Word session", () => {
    const login = {
      ...LOGIN_FIXTURE,
      user: { ...LOGIN_FIXTURE.user, must_change_password: true },
    };
    expect(() => storeSession(login)).toThrow("Change your password");
    expect(localStorage.getItem("lq-ai-word-addin-session")).toBeNull();
    const cached = { ...login, expires_at: Date.now() + 60000 };
    localStorage.setItem("lq-ai-word-addin-session", JSON.stringify(cached));
    expect(getSession()).toBeNull();
    expect(localStorage.getItem("lq-ai-word-addin-session")).toBeNull();
  });

  it("round-trips the session through localStorage", () => {
    const stored = storeSession(LOGIN_FIXTURE);
    expect(stored.access_token).toBe(access("access-1"));
    expect(stored.refresh_token).toBe(refreshToken("refresh-1"));
    expect(stored.user.email).toBe("alice@example.com");
    // expires_at derived from now + expires_in seconds.
    expect(stored.expires_at).toBe(Date.parse("2026-05-21T13:00:00Z"));

    const read = getSession();
    expect(read).toEqual(stored);
  });

  it("returns null when no session is stored", () => {
    expect(getSession()).toBeNull();
  });

  it("drops malformed payloads on read", () => {
    localStorage.setItem("lq-ai-word-addin-session", "not-json");
    expect(getSession()).toBeNull();

    localStorage.setItem("lq-ai-word-addin-session", JSON.stringify({ access_token: "x" }));
    // Missing required fields → should be cleaned up + null returned.
    expect(getSession()).toBeNull();
    expect(localStorage.getItem("lq-ai-word-addin-session")).toBeNull();
  });

  it("updates only the token-related fields on refresh", () => {
    const stored = storeSession(LOGIN_FIXTURE);
    const refresh: TokenRefreshResponseWire = {
      access_token: access("access-2"),
      refresh_token: refreshToken("refresh-2"),
      token_type: "Bearer",
      expires_in: 7200,
    };
    const updated = updateTokens(stored, refresh);
    expect(updated.access_token).toBe(access("access-2"));
    expect(updated.refresh_token).toBe(refreshToken("refresh-2"));
    expect(updated.expires_at).toBe(Date.parse("2026-05-21T14:00:00Z"));
    // User record is preserved across refresh.
    expect(updated.user.email).toBe("alice@example.com");
  });

  it("clearSession removes the persisted payload", () => {
    storeSession(LOGIN_FIXTURE);
    expect(getSession()).not.toBeNull();
    clearSession();
    expect(getSession()).toBeNull();
  });
});

describe("refreshAccessToken", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("returns null when no session is present", async () => {
    const result = await refreshAccessToken();
    expect(result).toBeNull();
  });

  it("refuses credentials without a refresh token before persisting them", () => {
    expect(() => storeSession({ ...LOGIN_FIXTURE, refresh_token: undefined })).toThrow();
    expect(getSession()).toBeNull();
  });

  it("on success: returns updated session with new tokens", async () => {
    storeSession(LOGIN_FIXTURE);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          access_token: access("access-2"),
          refresh_token: refreshToken("refresh-2"),
          token_type: "Bearer",
          expires_in: 1800,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const result = await refreshAccessToken();
    expect(result).not.toBeNull();
    expect(result!.access_token).toBe(access("access-2"));
    expect(result!.refresh_token).toBe(refreshToken("refresh-2"));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const request = fetchSpy.mock.calls[0][0] as Request;
    expect(request.url).toContain("/api/v1/word-addin/auth/refresh");
  });

  it("on backend error: clears session + returns null", async () => {
    storeSession(LOGIN_FIXTURE);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("nope", { status: 401 }));

    const result = await refreshAccessToken();
    expect(result).toBeNull();
    expect(getSession()).toBeNull();
  });

  it("retains the session on a network error so the user can retry", async () => {
    storeSession(LOGIN_FIXTURE);
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));

    const result = await refreshAccessToken();
    expect(result).toBeNull();
    expect(getSession()?.access_token).toBe(access("access-1"));
  });

  it("coalesces concurrent callers around a single fetch", async () => {
    storeSession(LOGIN_FIXTURE);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          access_token: access("access-2"),
          refresh_token: refreshToken("refresh-2"),
          token_type: "Bearer",
          expires_in: 1800,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const [a, b, c] = await Promise.all([
      refreshAccessToken(),
      refreshAccessToken(),
      refreshAccessToken(),
    ]);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(a?.access_token).toBe(access("access-2"));
    expect(b?.access_token).toBe(access("access-2"));
    expect(c?.access_token).toBe(access("access-2"));
  });
});

describe("authenticatedFetch", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("returns 401 immediately when no session is stored", async () => {
    const res = await authenticatedFetch("/playbooks");
    expect(res.status).toBe(401);
  });

  it("attaches the bearer token + returns the response when status is not 401", async () => {
    storeSession(LOGIN_FIXTURE);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    const res = await authenticatedFetch("/playbooks");
    expect(res.status).toBe(200);
    const init = fetchSpy.mock.calls[0][1] as RequestInit;
    const headers = new Headers(init.headers);
    expect(headers.get("Authorization")).toBe("Bearer " + access("access-1"));
  });

  it("retries once with refreshed token on 401", async () => {
    storeSession(LOGIN_FIXTURE);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      // First call to the protected endpoint: 401.
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      // Refresh call: success.
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: access("access-2"),
            refresh_token: refreshToken("refresh-2"),
            token_type: "Bearer",
            expires_in: 1800,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      // Retry: success.
      .mockResolvedValueOnce(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );

    const res = await authenticatedFetch("/playbooks");
    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    const refreshRequest = fetchSpy.mock.calls[1][0] as Request;
    expect(refreshRequest.url).toContain("/api/v1/word-addin/auth/refresh");

    // Third call (the retry) carries the new bearer token.
    const retryInit = fetchSpy.mock.calls[2][1] as RequestInit;
    const retryHeaders = new Headers(retryInit.headers);
    expect(retryHeaders.get("Authorization")).toBe("Bearer " + access("access-2"));
  });

  it("returns the original 401 if refresh fails", async () => {
    storeSession(LOGIN_FIXTURE);
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 })); // refresh fails

    const res = await authenticatedFetch("/playbooks");
    expect(res.status).toBe(401);
    expect(getSession()).toBeNull();
  });
});

describe("logout", () => {
  it("discards private state on logout and keeps display preferences for the next account", async () => {
    storeSession(LOGIN_FIXTURE);
    store.set(selectedSkillNamesAtom, ["review"]);
    store.set(skillInputDefsAtom, { review: [] });
    store.set(skillInputValuesAtom, { review: { client: "Synthetic A" } });
    store.set(selectedModelIdAtom, "model-a");
    store.set(skillsAtom, [{ name: "review", version: "1", scope: "user", title: "Review" }]);
    store.set(textSizeAtom, 18);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
    await logout();
    expect(store.get(selectedSkillNamesAtom)).toEqual([]);
    expect(store.get(skillInputDefsAtom)).toEqual({});
    expect(store.get(skillInputValuesAtom)).toEqual({});
    storeSession({ ...LOGIN_FIXTURE, user: { ...LOGIN_FIXTURE.user, id: "B" } });
    expect(store.get(skillsAtom)).toEqual([]);
    expect(store.get(modelsAtom).data).toEqual([]);
    expect(store.get(selectedModelIdAtom)).toBeNull();
    expect(store.get(textSizeAtom)).toBe(18);
  });

  it("ignores a refresh that completes after a new sign-in", async () => {
    storeSession(LOGIN_FIXTURE);
    const tokens = { access_token: "old-refresh", refresh_token: "old", expires_in: 60 };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(tokens), { headers: { "Content-Type": "application/json" } })
    );
    const pending = refreshAccessToken();
    storeSession({
      ...LOGIN_FIXTURE,
      access_token: access("B"),
      user: { ...LOGIN_FIXTURE.user, id: "B" },
    });
    expect(await pending).toBeNull();
    expect(getSession()?.access_token).toBe(access("B"));
  });

  it("does not replay an old account's request after a late 401", async () => {
    storeSession(LOGIN_FIXTURE);
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 401 }));
    const old = authenticatedFetch("/word-addin/document-edits", { method: "POST", body: "A" });
    storeSession({ ...LOGIN_FIXTURE, user: { ...LOGIN_FIXTURE.user, id: "B" } });
    await old;
    expect(fetch).toHaveBeenCalledOnce();
    expect(getSession()?.user.id).toBe("B");
  });

  it("clears the selected fields if the session expires", async () => {
    storeSession(LOGIN_FIXTURE);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(null, { status: 401 }));
    store.set(skillInputValuesAtom, { review: { client: "Synthetic A" } });
    await refreshAccessToken();
    expect(store.get(skillInputValuesAtom)).toEqual({});
  });

  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("calls /word-addin/auth/logout with only the revocation secret + clears the local session", async () => {
    storeSession(LOGIN_FIXTURE);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 204 }));

    await logout();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const request = fetchSpy.mock.calls[0][0] as Request;
    expect(request.url).toContain("/api/v1/word-addin/auth/logout");
    expect(request.headers.has("Authorization")).toBe(false);
    expect(await request.json()).toEqual({ logout_token: LOGIN_FIXTURE.logout_token });
    expect(getSession()).toBeNull();
  });

  it("clears the local session even if the backend errors", async () => {
    storeSession(LOGIN_FIXTURE);
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));

    await logout();
    expect(getSession()).toBeNull();
  });

  it("is a no-op when no session is stored", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await logout();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("generated client auth interceptor", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("attaches the bearer token to generated-client requests", async () => {
    storeSession(LOGIN_FIXTURE);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    await listSkillsApiV1SkillsGet();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const request = fetchSpy.mock.calls[0][0] as Request;
    expect(request.headers.get("Authorization")).toBe("Bearer " + access("access-1"));
  });

  it("attaches no Authorization header when no session exists", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    await listSkillsApiV1SkillsGet();

    const request = fetchSpy.mock.calls[0][0] as Request;
    expect(request.headers.has("Authorization")).toBe(false);
  });
});

describe("shared Word sessions", () => {
  const key = "lq-ai-word-addin-session";
  const rotated = {
    access_token: access("rotated"),
    refresh_token: refreshToken("rotated-refresh"),
    expires_in: 60,
  };
  beforeEach(() => {
    localStorage.clear();
    storeSession(LOGIN_FIXTURE);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("handles an enrollment requirement on the actual retried credentials", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json(rotated))
      .mockResolvedValueOnce(
        Response.json({ detail: { code: "mfa_enrollment_required" } }, { status: 403 })
      );
    await expect(apiRequest("/models")).rejects.toMatchObject({ code: "mfa_enrollment_required" });
    expect(new Headers(fetch.mock.calls[2][1]?.headers).get("Authorization")).toBe(
      "Bearer " + access("rotated")
    );
    expect(getSession()).toBeNull();
  });

  it("ignores a restriction on earlier credentials before a storage event", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({ detail: { code: "password_change_required" } }, { status: 403 })
    );
    const request = apiRequest("/models");
    localStorage.setItem(key, JSON.stringify({ ...getSession(), ...rotated }));
    await expect(request).rejects.toMatchObject({ code: "password_change_required" });
    expect(getSession()?.access_token).toBe(access("rotated"));
  });

  it("serializes concurrent refreshes from two panes sharing a login", async () => {
    vi.resetModules();
    const sibling = await import("@/taskpane/auth");
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json(rotated));
    const results = await Promise.all([refreshAccessToken(), sibling.refreshAccessToken()]);
    expect(fetch).toHaveBeenCalledOnce();
    expect(results.map((value) => value?.access_token)).toEqual([
      access("rotated"),
      access("rotated"),
    ]);
  });

  it.each([200, 401])(
    "preserves a newer rotation after a late %i, even before a storage event",
    async (status) => {
      let finish!: (response: Response) => void;
      const pending = new Promise<Response>((resolve) => {
        finish = resolve;
      });
      const fetch = vi.spyOn(globalThis, "fetch").mockReturnValueOnce(pending);
      const old = refreshAccessToken();
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
      localStorage.setItem(key, JSON.stringify({ ...getSession(), ...rotated }));
      finish(Response.json(status === 401 ? {} : LOGIN_FIXTURE, { status }));
      expect((await old)?.access_token).toBe(access("rotated"));
      expect(getSession()?.refresh_token).toBe(refreshToken("rotated-refresh"));
    }
  );

  it.each(["logout", "new login", "new account"])(
    "does not overwrite or replay after %s in another pane",
    async (change) => {
      let finish!: (response: Response) => void;
      const pending = new Promise<Response>((resolve) => {
        finish = resolve;
      });
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(new Response(null, { status: 401 }))
        .mockReturnValueOnce(pending);
      const old = authenticatedFetch("/word-addin/document-edits", {
        method: "POST",
        body: "private",
      });
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
      const next = {
        ...getSession(),
        loginId: "replacement",
        access_token: access("other"),
        user: {
          ...LOGIN_FIXTURE.user,
          id: change === "new account" ? "bob" : LOGIN_FIXTURE.user.id,
        },
      };
      if (change === "logout") localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(next));
      finish(Response.json(rotated));
      expect((await old).status).toBe(401);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(getSession()?.access_token).toBe(change === "logout" ? undefined : access("other"));
    }
  );

  it("uses a sibling rotation on a late 401 without rotating again or clearing private state", async () => {
    const changed = vi.fn();
    const unsubscribe = subscribeToSession(changed);
    try {
      store.set(selectedSkillNamesAtom, ["private"]);
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(new Response(null, { status: 401 }))
        .mockResolvedValueOnce(Response.json({}));
      const result = authenticatedFetch("/models");
      localStorage.setItem(key, JSON.stringify({ ...getSession(), ...rotated }));
      window.dispatchEvent(new StorageEvent("storage", { key }));
      expect(changed).toHaveBeenCalledOnce();
      expect((await result).ok).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(new Headers(fetch.mock.calls[1][1]?.headers).get("Authorization")).toBe(
        "Bearer " + access("rotated")
      );
      expect(store.get(selectedSkillNamesAtom)).toEqual(["private"]);

      localStorage.setItem(key, JSON.stringify({ ...getSession(), loginId: "new" }));
      expect((await authenticatedFetch("/models")).status).toBe(401);
      expect(fetch).toHaveBeenCalledTimes(2);
      window.dispatchEvent(new StorageEvent("storage", { key }));
      expect(store.get(selectedSkillNamesAtom)).toEqual([]);
      expect(changed).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
    }
  });

  it("requires sign-in instead of racing an uncoordinated refresh without Web Locks", async () => {
    vi.stubGlobal("navigator", {});
    const fetch = vi.spyOn(globalThis, "fetch");
    expect(await refreshAccessToken()).toBeNull();
    expect(getSession()).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});

// @vitest-environment-options {"url":"https://word.example.test"}
import { Buffer } from "node:buffer";
import { webcrypto } from "node:crypto";
import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "@/auth/AuthContext";
import TaskPaneLogin from "@/auth/Login";
import { getSession, storeSession } from "@/taskpane/auth";

const login = {
  access_token: "lqw_" + "a".repeat(43),
  refresh_token: "lqr_" + "r".repeat(43),
  logout_token: "lqx_" + "x".repeat(43),
  expires_in: 600,
  user: { id: "alice", email: "alice@example.org", is_admin: false, mfa_enabled: true },
};
const code = "C".repeat(43);
const origin = "https://word.example.test";
const child = vi.fn();
const close = vi.fn();
const handlers: Record<string, (event: object) => void> = {};
const open = vi.fn();
const fetchMock = vi.fn<(request: Request) => Promise<Response>>();
let container: HTMLDivElement;
let root: Root;

function Pane() {
  const { user } = useAuth();
  return user ? <span>Welcome {user.id}</span> : <TaskPaneLogin />;
}

beforeEach(async () => {
  localStorage.clear();
  fetchMock.mockReset().mockImplementation(async () => Response.json(login));
  close.mockReset();
  child.mockReset();
  open.mockReset().mockImplementation((_url, _options, callback) =>
    callback({
      status: "ok",
      value: {
        addEventHandler: (key: string, handler: (event: object) => void) => {
          handlers[key] = handler;
        },
        messageChild: child,
        close,
      },
    })
  );
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("__WORD_LQ_API_PATH__", "/lq/api/v1");
  vi.stubGlobal("Office", {
    context: { requirements: { isSetSupported: () => true }, ui: { displayDialogAsync: open } },
    AsyncResultStatus: { Succeeded: "ok" },
    EventType: { DialogEventReceived: "closed", DialogMessageReceived: "message" },
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <MantineProvider>
        <AuthProvider>
          <Pane />
        </AuthProvider>
      </MantineProvider>
    )
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function start() {
  expect(container.querySelector("input")).toBeNull();
  expect(container.querySelector("button")?.textContent).toBe("Sign in to LQ.AI");
  await act(async () => container.querySelector("button")!.click());
  await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
  expect(open.mock.calls[0][0]).toBe(origin + "/lq-ai/login?word=1");
  handlers.message({ message: JSON.stringify({ type: "ready" }), origin });
  expect(child.mock.calls[0][1]).toEqual({ targetOrigin: origin });
  return JSON.parse(child.mock.calls[0][0]);
}

function reply(state: string, from: string | undefined = origin, extra = {}) {
  handlers.message({
    origin: from,
    message: JSON.stringify({ type: "authorized", code, state, ...extra }),
  });
}

it("opens the deployed app and exchanges only a bound code, once", async () => {
  const binding = await start();
  expect(binding.api).toBe("/lq/api/v1");
  expect(binding.code_challenge_method).toBe("S256");
  await act(async () => reply(binding.state));
  expect(container.textContent).toContain("Welcome alice");
  const request = fetchMock.mock.calls[0][0];
  expect(request.url).toBe(origin + "/lq/api/v1/word-addin/auth/exchange");
  expect(request.redirect).toBe("error");
  expect(request.headers.has("Authorization")).toBe(false);
  const body = await request.json();
  expect(body).toEqual({
    state: binding.state,
    code,
    callback: origin + "/lq-ai/login",
    code_verifier: expect.any(String),
  });
  const hash = await webcrypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(body.code_verifier)
  );
  expect(binding.code_challenge).toBe(Buffer.from(hash).toString("base64url"));
  expect(JSON.stringify(binding)).not.toContain(body.code_verifier);
  const stored = JSON.stringify(localStorage);
  for (const value of [body.code_verifier, code, binding.state])
    expect(stored).not.toContain(value);
  reply(binding.state);
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});

it.each([
  "origin",
  "missing origin",
  "state",
  "extra token",
  "cancel",
  "closed",
  "timeout",
  "denied",
])("stops on %s and ignores a later valid reply", async (failure) => {
  const { state } = await start();
  await act(async () => {
    if (failure === "origin") reply(state, "https://other.test");
    if (failure === "missing origin")
      handlers.message({ message: JSON.stringify({ type: "authorized", code, state }) });
    if (failure === "state") reply("stale");
    if (failure === "extra token") reply(state, origin, { access_token: "app" });
    if (failure === "cancel") container.querySelector("button")!.click();
    if (failure === "closed") handlers.closed({ error: 12006 });
    if (failure === "timeout") {
      vi.useFakeTimers();
      vi.setSystemTime(Date.now() + 301000);
      reply(state);
      vi.useRealTimers();
    }
    if (failure === "denied")
      handlers.message({ origin, message: JSON.stringify({ type: "denied" }) });
    reply(state);
  });
  expect(getSession()).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
  expect(container.querySelector("button")?.textContent).toBe("Sign in to LQ.AI");
});

it("does not open a dialog on unsupported Office", async () => {
  vi.stubGlobal("Office", undefined);
  await act(async () => container.querySelector("button")!.click());
  expect(open).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')).toBeTruthy();
});

it("refuses application tokens and never persists them", async () => {
  const { state } = await start();
  fetchMock.mockResolvedValueOnce(
    Response.json({ ...login, access_token: "app-token", refresh_token: "app-refresh" })
  );
  await act(async () => reply(state));
  expect(getSession()).toBeNull();
  expect(localStorage.length).toBe(0);
});

it("discards a pending exchange after another pane signs in", async () => {
  const { state } = await start();
  let finish!: (response: Response) => void;
  fetchMock.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  await act(async () => reply(state));
  await act(async () => {
    storeSession({ ...login, user: { ...login.user, id: "bob" } });
    finish(Response.json(login));
  });
  expect(getSession()?.user.id).toBe("bob");
  expect(fetchMock.mock.calls[1][0].url).toContain("/word-addin/auth/logout");
});

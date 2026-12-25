import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthProvider } from "@/auth/AuthContext";
import { App } from "@/taskpane/App";
import { getSession, storeSession } from "@/taskpane/auth";
import {
  readActiveWordForEditing,
  readActiveWordSelectionAnchor,
  watchWordSelection,
} from "@/word/WordDocx";

vi.mock("@/actions", () => ({ actions: { showNotification: vi.fn() } }));
vi.mock("@/components/chatPanel/ChatComposer", () => ({
  ChatComposer: ({ chips }: { chips?: { label: string }[] }) => (
    <span>{chips?.map((chip) => chip.label).join(" ")}</span>
  ),
}));
vi.mock("@/word/WordDocx", () => ({
  DEFAULT_REVISION_AUTHOR: "Reviewer",
  readActiveWordForEditing: vi.fn(async () => ({
    paragraphs: [{ index: 0, text: "Synthetic", runs: [], formatting: {} }],
    comments: [],
    warnings: [],
  })),
  readActiveWordSelectionAnchor: vi.fn(async () => ({ text: "", first: 0, last: 0 })),
  watchWordSelection: vi.fn(() => vi.fn()),
}));

const login = {
  access_token: "alice",
  refresh_token: "a",
  expires_in: 600,
  user: { id: "a", email: "alice@example.test", mfa_enabled: false, is_admin: false },
};
const version = {
  deployment_version: "0.3.1",
  addin_min_compatible_version: "0.3.0",
  addin_max_compatible_version: "0.3.99",
};
const models = vi.fn<() => Promise<Response>>();
const handshake = vi.fn<() => Promise<Response>>();
let root: Root;
let pane: HTMLDivElement;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { value: vi.fn(), configurable: true });
  models.mockReset().mockImplementation(async () => Response.json({ object: "list", data: [] }));
  handshake.mockReset().mockImplementation(async () => Response.json(version));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request | string) => {
      const path = new URL(typeof input === "string" ? input : input.url).pathname;
      if (path.endsWith("/word-addin/version")) return handshake();
      if (path.endsWith("/models")) return models();
      if (path.endsWith("/skills")) return Response.json([]);
      throw new Error("Unexpected request " + path);
    })
  );
  pane = document.createElement("div");
  document.body.appendChild(pane);
  root = createRoot(pane);
});
afterEach(() => {
  act(() => root.unmount());
  pane.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});
const mount = () =>
  act(async () =>
    root.render(
      <MantineProvider env="test">
        <AuthProvider>
          <App />
        </AuthProvider>
      </MantineProvider>
    )
  );
const untouched = () => {
  expect(readActiveWordForEditing).not.toHaveBeenCalled();
  expect(readActiveWordSelectionAnchor).not.toHaveBeenCalled();
  expect(watchWordSelection).not.toHaveBeenCalled();
};

it("waits for a real protected response, retries offline, then accepts a permitted empty catalog", async () => {
  storeSession(login);
  models.mockRejectedValueOnce(new Error("offline"));
  await mount();
  untouched();
  expect(pane.textContent).toContain("Sign out");
  await act(async () => pane.querySelector("button")!.click());
  expect(models).toHaveBeenCalledTimes(2);
  expect(readActiveWordForEditing).toHaveBeenCalledOnce();
  expect(readActiveWordSelectionAnchor).toHaveBeenCalledOnce();
  expect(watchWordSelection).toHaveBeenCalledOnce();
});

it.each(["mfa_enrollment_required", "password_change_required"])(
  "does not open Word on %s",
  async (code) => {
    storeSession(login);
    models.mockResolvedValueOnce(Response.json({ detail: { code } }, { status: 403 }));
    await mount();
    untouched();
    expect(getSession()).toBeNull();
    expect(pane.textContent).toContain(
      code === "mfa_enrollment_required" ? "Set up MFA" : "Change your password"
    );
  }
);

it("keeps even credentials behind a valid handshake and retries without reading Word", async () => {
  handshake.mockResolvedValueOnce(Response.json({}));
  await mount();
  untouched();
  expect(pane.querySelector('input[type="password"]')).toBeNull();
  await act(async () => pane.querySelector("button")!.click());
  expect(pane.querySelector('input[type="password"]')).toBeTruthy();
  expect(models).not.toHaveBeenCalled();
  untouched();
});

it("requires a changed Word selection after a sibling pane switches account", async () => {
  const first = storeSession(login);
  const highlight = {
    text: "Synthetic",
    first: 0,
    last: 0,
    firstInTable: false,
    lastInTable: false,
  };
  const read = vi.mocked(readActiveWordSelectionAnchor);
  read.mockResolvedValueOnce(highlight).mockResolvedValueOnce(highlight);
  await mount();
  expect(pane.textContent).toContain("Synthetic");
  await act(async () => {
    localStorage.setItem(
      "lq-ai-word-addin-session",
      JSON.stringify({
        ...first,
        loginId: "bob",
        user: { ...first.user, id: "b" },
      })
    );
    window.dispatchEvent(new StorageEvent("storage", { key: "lq-ai-word-addin-session" }));
  });
  expect(pane.textContent).not.toContain("Synthetic");
  expect(watchWordSelection).toHaveBeenCalledTimes(2);
  vi.useFakeTimers();
  const change = async (text: string) => {
    read.mockResolvedValueOnce({ ...highlight, text });
    await act(async () => {
      vi.mocked(watchWordSelection).mock.calls[1][0]();
      await vi.advanceTimersByTimeAsync(310);
    });
  };
  await change("Synthetic");
  expect(pane.textContent).not.toContain("Synthetic");
  await change("Synth");
  expect(pane.textContent).toContain("Synth");
});

it("stops watching a replaced login even before the storage event arrives", async () => {
  const first = storeSession(login);
  await mount();
  expect(readActiveWordSelectionAnchor).toHaveBeenCalledOnce();
  vi.useFakeTimers();
  localStorage.setItem(
    "lq-ai-word-addin-session",
    JSON.stringify({ ...first, loginId: "replaced" })
  );
  await act(async () => {
    vi.mocked(watchWordSelection).mock.calls[0][0]();
    await vi.advanceTimersByTimeAsync(310);
  });
  expect(readActiveWordSelectionAnchor).toHaveBeenCalledOnce();
});

it("does not authorize a replacement account with a late catalog from the previous login", async () => {
  const first = storeSession(login);
  let resolve!: (response: Response) => void;
  models
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      })
    )
    .mockResolvedValueOnce(Response.json({ detail: "denied" }, { status: 403 }));
  await mount();
  untouched();
  await act(async () => {
    localStorage.setItem(
      "lq-ai-word-addin-session",
      JSON.stringify({
        ...first,
        loginId: "new",
        access_token: "bob",
        user: { ...first.user, id: "b" },
      })
    );
    window.dispatchEvent(new StorageEvent("storage", { key: "lq-ai-word-addin-session" }));
  });
  await act(async () => resolve(Response.json({ object: "list", data: [] })));
  expect(models).toHaveBeenCalledTimes(2);
  expect(pane.textContent).toContain("verify access");
  expect(getSession()?.user.id).toBe("b");
  untouched();
});

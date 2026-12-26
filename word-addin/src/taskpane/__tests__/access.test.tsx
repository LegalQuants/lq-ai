import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthProvider } from "@/auth/AuthContext";
import { App } from "@/taskpane/App";
import { getSession, storeSession, updateTokens } from "@/taskpane/auth";
import type { ChatComposer } from "@/components/chatPanel/ChatComposer";
import { apiRequest } from "@/services/apiClient";
import { listSkillsApiV1SkillsGet } from "@/generated/sdk.gen";
import {
  editActiveWordDocumentInOrder,
  readActiveWordForEditing,
  readActiveWordSelectionAnchor,
  watchWordSelection,
} from "@/word/WordDocx";

vi.mock("@/actions", () => ({ actions: { showNotification: vi.fn() } }));
vi.mock("@/components/chatPanel/ChatComposer", () => ({
  ChatComposer: (props: Parameters<typeof ChatComposer>[0]) => {
    composer = props;
    return <span>{props.chips?.map((chip) => chip.label).join(" ")}</span>;
  },
}));
vi.mock("@/word/WordDocx", () => ({
  DEFAULT_REVISION_AUTHOR: "Reviewer",
  editActiveWordDocumentInOrder: vi.fn(),
  readActiveWordForEditing: vi.fn(async () => ({
    paragraphs: [{ index: 0, text: "Synthetic", runs: [], formatting: {} }],
    comments: [],
    warnings: [],
  })),
  readActiveWordSelectionAnchor: vi.fn(async () => ({ text: "", first: 0, last: 0 })),
  watchWordSelection: vi.fn(() => vi.fn()),
}));

const login = {
  access_token: "lqw_" + "a".repeat(43),
  refresh_token: "lqr_" + "a".repeat(43),
  logout_token: "lqx_" + "a".repeat(43),
  expires_in: 600,
  user: { id: "a", email: "alice@example.test", mfa_enabled: false, is_admin: false },
};
const version = {
  deployment_version: "0.3.1",
  addin_min_compatible_version: "0.3.0",
  addin_max_compatible_version: "0.3.99",
};
let composer: Parameters<typeof ChatComposer>[0];
const refresh = vi.fn<() => Promise<Response>>();
const protectedCall = vi.fn<() => Promise<Response>>();
const rotated = {
  access_token: "lqw_" + "n".repeat(43),
  refresh_token: "lqr_" + "n".repeat(43),
  expires_in: 600,
};
const unauthorized = () => new Response(null, { status: 401 });
const models = vi.fn<() => Promise<Response>>();
const handshake = vi.fn<() => Promise<Response>>();
let root: Root;
let pane: HTMLDivElement;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { request: (_name: string, run: () => unknown) => Promise.resolve().then(run) },
  });
  refresh.mockReset().mockImplementation(async () => Response.json(rotated));
  protectedCall.mockReset().mockImplementation(async () => unauthorized());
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
    vi.fn(async (input: Request | string, init?: RequestInit) => {
      const path = new URL(typeof input === "string" ? input : input.url).pathname;
      if (path.endsWith("/word-addin/version")) return handshake();
      if (path.endsWith("/models")) return models();
      if (path.endsWith("/skills")) return Response.json([]);
      if (path.endsWith("/auth/refresh")) return refresh();
      if (path.endsWith("/protected")) return protectedCall();
      if (path.endsWith("/word-addin/document-edits")) {
        const body = JSON.parse(String(init?.body));
        if (body.instruction === "Denied") return protectedCall();
        return Response.json({
          content: "Review",
          errors: [],
          proposal: {
            reason: "Private proposal",
            operations: [{ kind: "rewrite", paragraph: body.document.blocks[0].id, text: "New" }],
          },
        });
      }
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
  Reflect.deleteProperty(navigator, "locks");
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

it("keeps dialog sign-in behind a valid handshake and retries without reading Word", async () => {
  handshake.mockResolvedValueOnce(Response.json({}));
  await mount();
  untouched();
  expect(pane.querySelector('input[type="password"]')).toBeNull();
  await act(async () => pane.querySelector("button")!.click());
  expect(pane.querySelector("input")).toBeNull();
  expect(pane.textContent).toContain("Sign in to LQ.AI");
  expect(models).not.toHaveBeenCalled();
  untouched();
});

it.each(["refresh offline", "refresh 503", "second 401"])(
  "suspends a mounted chat on %s and requires a new protected check",
  async (failure) => {
    const original = storeSession(login);
    await mount();
    await act(async () => composer.onSend("Propose", vi.fn()));
    const apply = pane.querySelector<HTMLButtonElement>('[aria-label="Apply change 1 now"]')!;
    expect(apply).toBeTruthy();
    if (failure === "refresh offline") refresh.mockRejectedValueOnce(new Error("offline"));
    if (failure === "refresh 503")
      refresh.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const stale = composer;
    const selection = vi.mocked(watchWordSelection).mock.calls[0][0];
    const stop = vi.mocked(watchWordSelection).mock.results[0].value;
    await act(async () => {
      await expect(apiRequest("/protected")).rejects.toMatchObject({ status: 401 });
      // Still in the same task, before React has necessarily removed the old controls.
      apply.click();
      stale.onSend("Old pane", vi.fn());
    });
    expect(protectedCall).toHaveBeenCalledTimes(failure === "second 401" ? 2 : 1);
    expect(refresh).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    expect(pane.textContent).toContain("verify access");
    expect(pane.textContent).not.toContain("Private proposal");
    expect(getSession()?.loginId).toBe(original.loginId);
    // Neither token rotation alone nor an offline retry restores Word access.
    await act(async () => {
      updateTokens(getSession()!, { ...rotated, access_token: "lqw_" + "s".repeat(43) });
    });
    vi.useFakeTimers();
    await act(async () => {
      selection();
      await vi.advanceTimersByTimeAsync(310);
    });
    vi.useRealTimers();
    models.mockRejectedValueOnce(new Error("offline"));
    await act(async () => pane.querySelector("button")!.click());
    expect(models).toHaveBeenCalledTimes(2);
    expect(readActiveWordForEditing).toHaveBeenCalledTimes(2);
    expect(readActiveWordSelectionAnchor).toHaveBeenCalledOnce();
    expect(editActiveWordDocumentInOrder).not.toHaveBeenCalled();
    await act(async () => pane.querySelector("button")!.click());
    expect(models).toHaveBeenCalledTimes(3);
    expect(watchWordSelection).toHaveBeenCalledTimes(2);
    expect(readActiveWordForEditing).toHaveBeenCalledTimes(3);
    expect(pane.textContent).not.toContain("Private proposal");
    expect(protectedCall).toHaveBeenCalledTimes(failure === "second 401" ? 2 : 1);
  }
);

it("suspends on the document request itself without replaying the turn on retry", async () => {
  storeSession(login);
  await mount();
  await act(async () => composer.onSend("Denied", vi.fn()));
  expect(pane.textContent).toContain("verify access");
  await act(async () => pane.querySelector("button")!.click());
  expect(models).toHaveBeenCalledTimes(2);
  expect(protectedCall).toHaveBeenCalledTimes(2);
  expect(watchWordSelection).toHaveBeenCalledTimes(2);
});

it("also suspends when a protected generated request ends in 401", async () => {
  storeSession(login);
  await mount();
  vi.mocked(fetch).mockResolvedValueOnce(unauthorized());
  await act(async () => {
    await listSkillsApiV1SkillsGet();
  });
  expect(pane.textContent).toContain("verify access");
  expect(vi.mocked(watchWordSelection).mock.results[0].value).toHaveBeenCalledOnce();
});

it.each(["rotation", "replacement"])("ignores a late second denial after %s", async (change) => {
  storeSession(login);
  await mount();
  protectedCall.mockResolvedValueOnce(unauthorized()).mockImplementationOnce(async () => {
    const next = { ...rotated, access_token: "lqw_" + "s".repeat(43) };
    if (change === "rotation") updateTokens(getSession()!, next);
    else storeSession({ ...login, ...next });
    return unauthorized();
  });
  await act(async () => {
    await expect(apiRequest("/protected")).rejects.toMatchObject({ status: 401 });
  });
  expect(getSession()?.access_token).toBe("lqw_" + "s".repeat(43));
  expect(pane.textContent).toContain(login.user.email);
  expect(models).toHaveBeenCalledTimes(change === "rotation" ? 1 : 2);
  expect(watchWordSelection).toHaveBeenCalledTimes(change === "rotation" ? 1 : 2);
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
        access_token: "lqw_" + "b".repeat(43),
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

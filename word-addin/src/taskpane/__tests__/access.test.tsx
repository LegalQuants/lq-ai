import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as documentEditsTurn from "@/lib/chat/documentEditsTurn";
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

const sessionKey = "lq-ai-word-addin-session";
const retry = () => act(async () => pane.querySelector("button")!.click());
const turns = () => documentCalls().length;

it("blocks stale actions before the wake event and waits for a protected retry", async () => {
  vi.useFakeTimers();
  const original = storeSession({ ...login, expires_in: 10 });
  await mount();
  await act(async () => composer.onSend("Propose", vi.fn()));
  const apply = pane.querySelector<HTMLButtonElement>('[aria-label="Apply change 1 now"]')!;
  const show = pane.querySelector<HTMLButtonElement>(
    '[aria-label="Show change 1 in the document"]'
  )!;
  const stale = composer;
  const change = vi.mocked(watchWordSelection).mock.calls[0][0];
  const run = vi.fn();
  vi.stubGlobal("Word", { run });
  vi.setSystemTime(original.expires_at);
  await act(async () => {
    change();
    show.click();
    apply.click();
    stale.onSend("Stale send", vi.fn());
    await vi.advanceTimersByTimeAsync(310);
  });
  expect(run).not.toHaveBeenCalled();
  expect(editActiveWordDocumentInOrder).not.toHaveBeenCalled();
  expect(readActiveWordForEditing).toHaveBeenCalledTimes(2);
  expect(readActiveWordSelectionAnchor).toHaveBeenCalledOnce();
  expect(turns()).toBe(1);
  await act(async () => {
    window.dispatchEvent(new Event("pageshow"));
  });
  expect(pane.textContent).toContain("access is paused");
  expect(vi.mocked(watchWordSelection).mock.results[0].value).toHaveBeenCalledOnce();
  refresh.mockRejectedValueOnce(new Error("offline"));
  await retry();
  expect(pane.textContent).toContain("access is paused");
  expect(models).toHaveBeenCalledOnce();
  let finish!: (r: Response) => void;
  models.mockReturnValueOnce(
    new Promise((r) => {
      finish = r;
    })
  );
  await retry();
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(getSession()?.loginId).toBe(original.loginId);
  expect(pane.textContent).toContain("Checking account");
  await act(async () => {
    change();
    stale.onSend("Before verification", vi.fn());
    await vi.advanceTimersByTimeAsync(310);
  });
  expect(readActiveWordForEditing).toHaveBeenCalledTimes(2);
  expect(readActiveWordSelectionAnchor).toHaveBeenCalledOnce();
  await act(async () => finish(Response.json({ data: [] })));
  expect(pane.querySelector("main.lq-app")?.getAttribute("style") ?? "").not.toContain(
    "display: none"
  );
  expect(pane.textContent).not.toContain("Try again or sign out");
  expect(pane.textContent).toContain("Private proposal");
  expect(watchWordSelection).toHaveBeenCalledTimes(2);
  expect(turns()).toBe(1);
  await act(async () => composer.onSend("Fresh request", vi.fn()));
  expect(turns()).toBe(2);
});

it("locks on the timer, ignores a sibling's rotation alone and validates the new access", async () => {
  vi.useFakeTimers();
  const original = storeSession({ ...login, expires_in: 1 });
  await mount();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(pane.textContent).toContain("access is paused");
  await act(async () => {
    localStorage.setItem(
      sessionKey,
      JSON.stringify({
        ...original,
        ...rotated,
        expires_at: Date.now() + 60000,
      })
    );
    window.dispatchEvent(new StorageEvent("storage", { key: sessionKey }));
  });
  expect(pane.textContent).toContain("access is paused");
  models.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await retry();
  expect(pane.textContent).toContain("access is paused");
  expect(watchWordSelection).toHaveBeenCalledOnce();
  await retry();
  expect(refresh).not.toHaveBeenCalled();
  expect(models).toHaveBeenCalledTimes(3);
  expect(watchWordSelection).toHaveBeenCalledTimes(2);
});

it("does not start a document read if the catalog arrives at the deadline", async () => {
  vi.useFakeTimers();
  const original = storeSession(login);
  models.mockImplementationOnce(async () => {
    vi.setSystemTime(original.expires_at);
    return Response.json({ data: [] });
  });
  await mount();
  untouched();
  expect(pane.textContent).toContain("access is paused");
});

it("does not open an expired saved login after a refused refresh", async () => {
  vi.useFakeTimers();
  const original = storeSession(login);
  vi.setSystemTime(original.expires_at);
  refresh.mockResolvedValueOnce(unauthorized());
  await mount();
  expect(refresh).toHaveBeenCalledOnce();
  expect(getSession()).toBeNull();
  expect(pane.textContent).toContain("Sign in to LQ.AI");
  untouched();
});

it("drops a late renewal when another pane changes account during the pause", async () => {
  vi.useFakeTimers();
  storeSession({ ...login, expires_in: 1 });
  await mount();
  await act(async () => composer.onSend("Propose", vi.fn()));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  let finish!: (r: Response) => void;
  refresh.mockReturnValueOnce(
    new Promise((r) => {
      finish = r;
    })
  );
  await retry();
  await act(async () => {
    storeSession({ ...login, user: { ...login.user, id: "b", email: "bob@example.test" } });
  });
  await act(async () => finish(Response.json(rotated)));
  expect(pane.textContent).toContain("bob@example.test");
  expect(pane.textContent).not.toContain("Private proposal");
  expect(getSession()?.user.id).toBe("b");
  expect(getSession()?.access_token).toBe(login.access_token);
  expect(turns()).toBe(1);
  expect(models).toHaveBeenCalledTimes(2);
});

it("keeps an in-flight approval unverified across expiry and requires a read-only check", async () => {
  vi.useFakeTimers();
  storeSession({ ...login, expires_in: 1 });
  await mount();
  await act(async () => composer.onSend("Propose", vi.fn()));
  let release!: () => void;
  const delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.mocked(editActiveWordDocumentInOrder).mockImplementationOnce(async () => {
    await delay;
    return { applied: [0], failed: [], texts: ["New"], wrote: true };
  });
  await act(async () =>
    pane.querySelector<HTMLButtonElement>('[aria-label="Apply change 1 now"]')!.click()
  );
  expect(editActiveWordDocumentInOrder).toHaveBeenCalledOnce();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
    release();
  });
  expect(pane.textContent).toContain("access is paused");
  expect(readActiveWordForEditing).toHaveBeenCalledTimes(2);
  refresh.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await retry();
  expect(pane.textContent).toContain("access is paused");
  await retry();
  expect(pane.textContent).toContain("Unverified");
  expect(readActiveWordForEditing).toHaveBeenCalledTimes(2);
  await act(async () => {
    composer.commandContext.clear();
    composer.onSend("Blocked", vi.fn());
  });
  expect(turns()).toBe(1);
  const initial = await vi.mocked(readActiveWordForEditing).mock.results[0].value;
  vi.mocked(readActiveWordForEditing).mockResolvedValueOnce({
    ...initial,
    paragraphs: [{ ...initial.paragraphs[0], text: "New" }],
  });
  const check = Array.from(pane.querySelectorAll("button")).find(
    (b) => b.textContent === "Check again"
  )!;
  await act(async () => check.click());
  expect(pane.textContent).not.toContain("Unverified");
  expect(readActiveWordForEditing).toHaveBeenCalledTimes(3);
  expect(editActiveWordDocumentInOrder).toHaveBeenCalledOnce();
  expect(turns()).toBe(1);
});

it("never replays a document turn if the access deadline passed during refresh", async () => {
  vi.useFakeTimers();
  const original = storeSession(login);
  await mount();
  refresh.mockImplementationOnce(async () => {
    vi.setSystemTime(original.expires_at);
    return Response.json(rotated);
  });
  await act(async () => composer.onSend("Denied", vi.fn()));
  expect(protectedCall).toHaveBeenCalledOnce();
  expect(pane.textContent).toContain("access is paused");
  await retry();
  expect(models).toHaveBeenCalledTimes(2);
  expect(turns()).toBe(1);
});

// The sibling has already refreshed this login. The mounted pane still owns
// the earlier catalog deadline, even though it will send the newer bearer.
async function mountWithSiblingRotation() {
  vi.useFakeTimers();
  const first = storeSession({ ...login, expires_in: 10 });
  await mount();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
    localStorage.setItem(
      sessionKey,
      JSON.stringify({ ...first, ...rotated, expires_at: Date.now() + 60000 })
    );
    window.dispatchEvent(new StorageEvent("storage", { key: sessionKey }));
  });
  expect(getSession()?.expires_at).toBeGreaterThan(first.expires_at);
  expect(models).toHaveBeenCalledOnce();
  return first.expires_at;
}

const reply = (content: string) =>
  Response.json({ content, errors: [], proposal: { reason: "", operations: [] } });

const regenerate = () =>
  act(async () => {
    const button = pane.querySelector<HTMLButtonElement>('[aria-label="Regenerate response"]');
    expect(button).toBeTruthy();
    button!.click();
  });

const documentCalls = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([input]) => String(input).endsWith("/word-addin/document-edits"));

it.each(["send", "regenerate"])(
  "never retries a %s past this pane's deadline with a sibling's longer-lived token",
  async (action) => {
    const deadline = await mountWithSiblingRotation();
    await act(async () => composer.onSend("Propose", vi.fn()));
    if (action === "regenerate") {
      protectedCall.mockResolvedValueOnce(reply("Original answer"));
      await act(async () => composer.onSend("Denied", vi.fn()));
      expect(pane.textContent).toContain("Original answer");
    }
    const initial = turns();
    let finish!: (response: Response) => void;
    refresh.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    protectedCall
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(reply("Unexpected replay"));
    if (action === "send") await act(async () => composer.onSend("Denied", vi.fn()));
    else await regenerate();
    expect(refresh).toHaveBeenCalledOnce();
    expect(turns()).toBe(initial + 1);
    expect(new Headers(documentCalls().at(-1)?.[1]?.headers).get("Authorization")).toBe(
      "Bearer " + rotated.access_token
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(deadline - Date.now());
    });
    expect(pane.textContent).toContain("access is paused");
    expect(getSession()!.expires_at).toBeGreaterThan(Date.now());
    await act(async () => {
      finish(Response.json({ ...rotated, access_token: "lqw_" + "b".repeat(43) }));
    });
    expect(turns()).toBe(initial + 1);
    expect(pane.textContent).not.toContain("Unexpected replay");
    expect(pane.textContent).toContain("access is paused");
    await retry();
    expect(models).toHaveBeenCalledTimes(2);
    expect(pane.textContent).toContain("Private proposal");
    expect(turns()).toBe(initial + 1);
    protectedCall.mockReset().mockResolvedValueOnce(reply("Resubmitted"));
    await act(async () => composer.onSend("Denied", vi.fn()));
    expect(turns()).toBe(initial + 2);
    expect(pane.textContent).toContain("Resubmitted");
  }
);

it.each([200, 401])(
  "ignores a delayed %i from a turn started before protected renewal",
  async (status) => {
    const deadline = await mountWithSiblingRotation();
    let finish!: (response: Response) => void;
    protectedCall.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    await act(async () => composer.onSend("Denied", vi.fn()));
    expect(turns()).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(deadline - Date.now());
    });
    await retry();
    expect(models).toHaveBeenCalledTimes(2);
    expect(pane.textContent).not.toContain("Try again or sign out");
    await act(async () => {
      finish(status === 401 ? unauthorized() : reply("Stale response"));
    });
    expect(turns()).toBe(1);
    expect(refresh).not.toHaveBeenCalled();
    expect(pane.textContent).not.toContain("Stale response");
    await act(async () => composer.onSend("Fresh", vi.fn()));
    expect(turns()).toBe(2);
  }
);

it("allows one same-login document retry before the verified deadline", async () => {
  const deadline = await mountWithSiblingRotation();
  protectedCall.mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(reply("Recovered"));
  refresh.mockImplementationOnce(async () => {
    vi.setSystemTime(deadline - 1);
    return Response.json({ ...rotated, access_token: "lqw_" + "b".repeat(43) });
  });
  await act(async () => composer.onSend("Denied", vi.fn()));
  expect(turns()).toBe(2);
  expect(refresh).toHaveBeenCalledOnce();
  expect(pane.textContent).toContain("Recovered");
  expect(models).toHaveBeenCalledOnce();
});

it("does not dispatch when serializing the document reaches the original deadline", async () => {
  const deadline = await mountWithSiblingRotation();
  const toRequest = documentEditsTurn.toDocumentEditsRequest;
  const serialize = vi
    .spyOn(documentEditsTurn, "toDocumentEditsRequest")
    .mockImplementationOnce((...args) => {
      const body = toRequest(...args);
      return {
        ...body,
        toJSON() {
          vi.setSystemTime(deadline);
          return body;
        },
      };
    });
  try {
    await act(async () => composer.onSend("Slow request", vi.fn()));
    expect(serialize).toHaveBeenCalledOnce();
    expect(Date.now()).toBe(deadline);
    expect(getSession()!.expires_at).toBeGreaterThan(deadline);
    expect(turns()).toBe(0);
    expect(refresh).not.toHaveBeenCalled();
  } finally {
    serialize.mockRestore();
  }
});

it("does not accept a body parsed after expiry, even if the headers arrived in time", async () => {
  const deadline = await mountWithSiblingRotation();
  const response = reply("Late body");
  const parse = response.json.bind(response);
  vi.spyOn(response, "json").mockImplementation(async () => {
    const body = await parse();
    vi.setSystemTime(deadline);
    return body;
  });
  protectedCall.mockResolvedValueOnce(response);
  await act(async () => composer.onSend("Denied", vi.fn()));
  expect(response.json).toHaveBeenCalledOnce();
  expect(turns()).toBe(1);
  expect(pane.textContent).not.toContain("Late body");
});

it("uses the new protected deadline only for an explicit regeneration after renewal", async () => {
  const deadline = await mountWithSiblingRotation();
  protectedCall
    .mockResolvedValueOnce(reply("Original"))
    .mockResolvedValueOnce(reply("Regenerated"));
  await act(async () => composer.onSend("Denied", vi.fn()));
  expect(pane.textContent).toContain("Original");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(deadline - Date.now());
  });
  expect(pane.textContent).toContain("access is paused");
  await retry();
  expect(models).toHaveBeenCalledTimes(2);
  expect(turns()).toBe(1);
  await regenerate();
  expect(turns()).toBe(2);
  expect(pane.textContent).toContain("Regenerated");
  expect(documentCalls().at(-1)?.[1]).not.toHaveProperty("checkAccess");
});

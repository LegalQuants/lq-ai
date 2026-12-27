import { act } from "react";
import { createRoot } from "react-dom/client";
import { MantineProvider } from "@mantine/core";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "@/taskpane/App";
import { fetchVersionInfo } from "@/services/versionClient";
import { initializeApp } from "@/services/bootstrap";

vi.mock("@/services/versionClient", () => ({ fetchVersionInfo: vi.fn() }));
vi.mock("@/services/bootstrap", () => ({ initializeApp: vi.fn(async () => Date.now() + 60000) }));
vi.mock("@/auth/AuthContext", () => ({
  useAuth: () => ({
    session: {
      loginId: "loginA",
      expires_at: Date.now() + 60000,
      user: { id: "a", email: "a@example.test" },
    },
  }),
}));
vi.mock("@/auth/Login", () => ({ default: () => <div>Login</div> }));
vi.mock("@/taskpane/DocumentChatTab", () => ({ DocumentChatTab: () => <div>Document pane</div> }));
vi.mock("@/features/settings/SettingsModal", () => ({ SettingsModal: () => null }));
vi.mock("@/taskpane/auth", () => ({
  getSession: () => ({ loginId: "loginA", expires_at: Date.now() + 60000 }),
  sameLogin: () => true,
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it.each(["addin_outdated", "deployment_outdated", "compatible", "unknown"] as const)(
  "handles %s before loading user data",
  async (status) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }));
    vi.mocked(fetchVersionInfo).mockResolvedValue({
      status,
      installed_version: "0.3",
      handshake: null,
      error: null,
    });
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(async () =>
        root.render(
          <MantineProvider>
            <App />
          </MantineProvider>
        )
      );
      if (status === "compatible") {
        expect(container.textContent).toContain("Document pane");
        expect(container.textContent).toContain("a@example.test");
        expect(container.querySelector("main h1")?.textContent).toBe("LQ.AI Chat");
        expect(container.querySelector('button[aria-label="Account and settings"]')).toBeTruthy();
        expect(container.querySelector('[role="tablist"]')).toBeNull();
        expect(initializeApp).toHaveBeenCalledOnce();
      } else if (status === "unknown") {
        expect(container.textContent).toContain("Try again");
        expect(container.textContent).not.toContain("Document pane");
        expect(initializeApp).not.toHaveBeenCalled();
      } else {
        expect(container.textContent).toContain("Refresh");
        expect(container.textContent).not.toContain("Document pane");
        expect(initializeApp).not.toHaveBeenCalled();
      }
    } finally {
      act(() => root.unmount());
    }
  }
);

it("keeps Word unmounted until a protected retry succeeds", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
  vi.mocked(fetchVersionInfo).mockResolvedValue({
    status: "compatible",
    installed_version: "0.3",
    handshake: null,
    error: null,
  });
  let allow!: (value: number | null) => void;
  vi.mocked(initializeApp).mockReturnValueOnce(
    new Promise<number | null>((resolve) => {
      allow = resolve;
    })
  );
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <MantineProvider>
          <App />
        </MantineProvider>
      )
    );
    expect(container.textContent).toContain("Checking account");
    expect(container.textContent).not.toContain("Document pane");
    await act(async () => allow(null));
    expect(container.textContent).not.toContain("Document pane");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("verify access");
    await act(async () => container.querySelector("button")!.click());
    expect(container.textContent).toContain("Document pane");
  } finally {
    act(() => root.unmount());
  }
});

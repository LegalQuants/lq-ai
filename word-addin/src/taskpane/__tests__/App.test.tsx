import { act } from "react";
import { createRoot } from "react-dom/client";
import { MantineProvider } from "@mantine/core";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "@/taskpane/App";
import { fetchVersionInfo } from "@/services/versionClient";
import { initializeApp } from "@/services/bootstrap";
import { actions } from "@/actions";

vi.mock("@/services/versionClient", () => ({ fetchVersionInfo: vi.fn() }));
vi.mock("@/services/bootstrap", () => ({ initializeApp: vi.fn(async () => {}) }));
vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ session: { user: { id: "a" } } }) }));
vi.mock("@/auth/Login", () => ({ default: () => <div>Login</div> }));
vi.mock("@/taskpane/DocumentChatTab", () => ({ DocumentChatTab: () => <div>Document pane</div> }));
vi.mock("@/features/settings/SettingsModal", () => ({ SettingsModal: () => null }));
vi.mock("@/actions", () => ({ actions: { showNotification: vi.fn() } }));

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
      if (status === "compatible" || status === "unknown") {
        expect(container.textContent).toContain("Document pane");
        expect(initializeApp).toHaveBeenCalledOnce();
        expect(actions.showNotification).toHaveBeenCalledTimes(status === "unknown" ? 1 : 0);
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

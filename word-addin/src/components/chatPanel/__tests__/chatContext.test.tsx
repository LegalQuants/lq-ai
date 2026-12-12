// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BlockingFrame } from "@/components/chatPanel/BlockingFrame";
import { itemChipView } from "@/lib/chat/chatChips";
import { ContextTray } from "@/components/chatPanel/ContextTray";
import type { ContextItem } from "@/components/chatPanel/chatPanelTypes";

// The two pieces of the context feature that carry behaviour rather than looks:
// the block that must really stop input, and the tray that decides what is sent.

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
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
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const render = async (ui: ReactNode) =>
  act(async () => root.render(<MantineProvider env="test">{ui}</MantineProvider>));

const items: ContextItem[] = [
  { id: "oa", kind: "officeAction", label: "Office action", tokens: 12400 },
  { id: "ref1", kind: "reference", label: "Smith", tokens: 3000 },
];

describe("BlockingFrame", () => {
  it("leaves the content usable when nothing blocks it", async () => {
    await render(
      <BlockingFrame>
        <button type="button">inside</button>
      </BlockingFrame>
    );
    expect(container.querySelector("button")?.closest("[inert]")).toBeNull();
    expect(container.textContent).not.toContain("Loading");
  });

  it("makes the content inert and shows the message while blocked", async () => {
    await render(
      <BlockingFrame
        block={{ message: "Loading the office action", detail: "Reading", progress: 40 }}
      >
        <button type="button">inside</button>
      </BlockingFrame>
    );
    expect(container.querySelector("button")?.closest("[inert]")).not.toBeNull();
    expect(container.textContent).toContain("Loading the office action");
    expect(container.textContent).toContain("Reading");
    expect(container.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(container.querySelector("[aria-busy='true']")).not.toBeNull();
  });

  it("is usable again once the block is cleared", async () => {
    const content = <button type="button">inside</button>;
    await render(<BlockingFrame block={{ message: "Working" }}>{content}</BlockingFrame>);
    await render(<BlockingFrame block={null}>{content}</BlockingFrame>);
    expect(container.querySelector("button")?.closest("[inert]")).toBeNull();
  });
});

describe("ContextTray", () => {
  const mount = (excluded: string[] = []) => {
    const onToggle = vi.fn();
    const onOpen = vi.fn();
    return {
      onToggle,
      onOpen,
      show: (ids = excluded) =>
        render(
          <ContextTray
            chips={items.map((item) =>
              itemChipView(item, "tray", { excluded: new Set(ids), onToggle, onOpen })
            )}
          />
        ),
    };
  };
  const byLabel = (label: string) =>
    container.querySelector<HTMLElement>(`[aria-label="${label}"]`);

  it("lists every item with a count and a token total", async () => {
    await mount().show();
    expect(container.textContent).toContain("Office action");
    expect(container.textContent).toContain("Smith");
    expect(container.textContent).toContain("2 of 2");
    expect(container.textContent).toContain("about 15k tokens");
  });

  it("reports a click on an item so the parent can show it", async () => {
    const tray = mount();
    await tray.show();
    await act(async () => byLabel("Open Office action")?.click());
    expect(tray.onOpen).toHaveBeenCalledWith(items[0]);
  });

  it("reports the include/exclude toggle", async () => {
    const tray = mount();
    await tray.show();
    await act(async () => byLabel("Leave out Smith")?.click());
    expect(tray.onToggle).toHaveBeenCalledWith("ref1");
  });

  it("counts only the items still in the chat", async () => {
    await mount(["ref1"]).show();
    expect(container.textContent).toContain("1 of 2");
    expect(container.textContent).toContain("about 12k tokens");
    expect(byLabel("Include Smith")).not.toBeNull();
  });
});

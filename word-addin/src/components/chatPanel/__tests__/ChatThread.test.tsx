// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "@/components/chatPanel/chatPanelTypes";
import { ChatThread } from "@/components/chatPanel/ChatThread";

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
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

const message = (id: string, role: "user" | "assistant", text: string): ChatMessage => ({
  id,
  role,
  parts: [{ type: "text", content: text }],
});

const messages = [
  message("1", "user", "first question"),
  message("2", "assistant", "first answer"),
  message("3", "user", "second question"),
];

const render = (props: Partial<Parameters<typeof ChatThread>[0]> = {}) =>
  act(async () =>
    root.render(
      <MantineProvider env="test">
        <ChatThread
          messages={messages}
          isLoading={false}
          welcome={{ title: "Welcome" }}
          {...props}
        />
      </MantineProvider>
    )
  );

// The text of the thread, in the order it appears.
const order = () => container.querySelector("[data-chat-thread]")?.textContent ?? "";
const before = (a: string, b: string) => {
  const contents = order();
  expect(contents).toContain(a);
  expect(contents).toContain(b);
  return contents.indexOf(a) < contents.indexOf(b);
};

it("shows the image description without loading an external image", async () => {
  await render({
    messages: [message("1", "assistant", "![Exhibit](https://example.invalid/a.png)")],
  });
  expect(order()).toContain("Exhibit");
  expect(container.querySelector("[data-chat-thread] img")).toBeNull();
});

describe("ChatThread inserts", () => {
  it("puts an insert after the message it follows", async () => {
    await render({ inserts: [{ key: "f", afterMessages: 2, node: <div>FILE</div> }] });
    expect(before("first answer", "FILE")).toBe(true);
    expect(before("FILE", "second question")).toBe(true);
  });

  it("puts an insert from before anything was said ahead of the first message", async () => {
    await render({ inserts: [{ key: "f", afterMessages: 0, node: <div>FILE</div> }] });
    expect(before("FILE", "first question")).toBe(true);
  });

  it("keeps several inserts in their own places", async () => {
    await render({
      inserts: [
        { key: "a", afterMessages: 1, node: <div>FILE-A</div> },
        { key: "b", afterMessages: 3, node: <div>FILE-B</div> },
      ],
    });
    expect(before("first question", "FILE-A")).toBe(true);
    expect(before("FILE-A", "first answer")).toBe(true);
    expect(before("second question", "FILE-B")).toBe(true);
  });

  it("puts an insert that is past the end at the end", async () => {
    await render({ inserts: [{ key: "f", afterMessages: 9, node: <div>FILE</div> }] });
    expect(before("second question", "FILE")).toBe(true);
  });

  it("shows an insert when there are no messages, and then drops the welcome", async () => {
    await render({
      messages: [],
      inserts: [{ key: "f", afterMessages: 0, node: <div>FILE</div> }],
    });
    expect(order()).toContain("FILE");
    expect(order()).not.toContain("Welcome");
  });

  it("shows the welcome when there are no messages and nothing inserted", async () => {
    await render({ messages: [] });
    expect(order()).toContain("Welcome");
  });
});

describe("ChatThread header", () => {
  it("sits above the messages", async () => {
    await render({ header: <div>CONTEXT CARD</div> });
    expect(before("CONTEXT CARD", "first question")).toBe(true);
  });

  it("sits above the welcome in an empty thread", async () => {
    await render({ messages: [], header: <div>CONTEXT CARD</div> });
    expect(before("CONTEXT CARD", "Welcome")).toBe(true);
  });
});

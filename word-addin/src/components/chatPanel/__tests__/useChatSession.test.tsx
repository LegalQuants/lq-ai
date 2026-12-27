// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ChatConnection,
  ChatDomain,
  ChatEvent,
  ChatRequest,
  ChatTool,
} from "@/components/chatPanel/chatPanelTypes";
import { useChatSession } from "@/components/chatPanel/useChatSession";

// The conversation loop with a connection the test scripts: each request gets the next
// list of events. Checks what each request carries, that tools run, that a tool needing
// approval waits for the user, and that the results go back to the model.

let container: HTMLDivElement;
let root: Root;
let hook: ReturnType<typeof useChatSession<{ count: number }>>;
let requests: ChatRequest[];
let replies: ChatEvent[][];

const connection: ChatConnection = {
  send: (request: ChatRequest) => {
    requests.push(structuredClone(request));
    const events = replies.shift() ?? [];
    return (async function* () {
      for (const event of events) yield event;
    })();
  },
};

const readTool = vi.fn(async () => ({ count: 3 }));
const editTool = vi.fn(async (input: unknown) => ({ applied: true, input }));

const tools: ChatTool[] = [
  { name: "read", description: "Read", inputSchema: { type: "object" }, execute: readTool },
  {
    name: "edit",
    description: "Edit",
    inputSchema: { type: "object" },
    needsApproval: true,
    execute: editTool,
  },
];

const domain: ChatDomain<{ count: number }> = {
  id: "test",
  createTools: () => tools,
  toContext: (value) => ({ count: value.count }),
};

const beforeSend = vi.fn<() => Promise<[]>>();

const Harness = () => {
  hook = useChatSession({
    domain,
    value: { count: 1 },
    onChange: () => undefined,
    settings: { modelId: "smart" },
    connection,
    beforeSend,
  });
  return null;
};

const toolStates = () =>
  hook.messages.flatMap((message) =>
    message.parts.flatMap((part) =>
      part.type === "tool-call" ? [`${part.name}:${part.state}`] : []
    )
  );

beforeEach(async () => {
  beforeSend.mockReset().mockResolvedValue([]);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  requests = [];
  replies = [];
  readTool.mockClear();
  editTool.mockClear();
  container = document.createElement("div");
  root = createRoot(container);
  await act(async () => root.render(<Harness />));
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("useChatSession", () => {
  it("sends the messages, the subject, the settings and the tool specs", async () => {
    replies.push([{ type: "text", delta: "Hi" }]);
    await act(() => hook.send("Hello"));
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      domainId: "test",
      subject: { count: 1 },
      settings: { modelId: "smart" },
      tools: [
        { name: "read", description: "Read", inputSchema: { type: "object" } },
        { name: "edit", description: "Edit", inputSchema: { type: "object" }, needsApproval: true },
      ],
    });
    expect(requests[0].messages.map((message) => message.role)).toEqual(["user"]);
    expect(hook.messages.at(-1)?.parts).toEqual([{ type: "text", content: "Hi" }]);
    expect(hook.isLoading).toBe(false);
  });

  it("runs a tool and sends its result back for the model's next step", async () => {
    replies.push([{ type: "tool-call", id: "c1", name: "read", input: {} }]);
    replies.push([{ type: "text", delta: "Three." }]);
    await act(() => hook.send("How many?"));
    expect(readTool).toHaveBeenCalledWith({}, { toolCallId: "c1" });
    expect(requests).toHaveLength(2);
    const sentCall = requests[1].messages[1].parts[0];
    expect(sentCall).toMatchObject({ type: "tool-call", state: "complete", output: { count: 3 } });
    expect(hook.messages.at(-1)?.parts).toEqual([{ type: "text", content: "Three." }]);
  });

  it("waits for the user before a tool that needs approval, and runs it once approved", async () => {
    replies.push([{ type: "tool-call", id: "c2", name: "edit", input: { to: 2 } }]);
    replies.push([{ type: "text", delta: "Done." }]);
    await act(() => hook.send("Change it"));
    expect(toolStates()).toEqual(["edit:approval-requested"]);
    expect(editTool).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);
    expect(hook.isLoading).toBe(false);

    await act(() => hook.approve("c2", true));
    expect(editTool).toHaveBeenCalledWith({ to: 2 }, { toolCallId: "c2" });
    expect(requests).toHaveLength(2);
    expect(toolStates()).toEqual(["edit:complete"]);
  });

  it("ends the turn after an approved tool when the connection is one-shot", async () => {
    connection.continuesAfterTools = false;
    try {
      replies.push([{ type: "tool-call", id: "c5", name: "edit", input: { to: 4 } }]);
      await act(() => hook.send("Change it"));
      await act(() => hook.approve("c5", true));
      expect(editTool).toHaveBeenCalledWith({ to: 4 }, { toolCallId: "c5" });
      expect(toolStates()).toEqual(["edit:complete"]);
      expect(requests).toHaveLength(1);

      // The result goes to the model with the next message instead.
      replies.push([{ type: "text", delta: "Noted." }]);
      await act(() => hook.send("Thanks"));
      expect(requests).toHaveLength(2);
      expect(requests[1].messages[1].parts[0]).toMatchObject({ state: "complete" });
    } finally {
      delete connection.continuesAfterTools;
    }
  });

  it("tells the model about a rejection without running the tool", async () => {
    replies.push([{ type: "tool-call", id: "c3", name: "edit", input: {} }]);
    replies.push([{ type: "text", delta: "Understood." }]);
    await act(() => hook.send("Change it"));
    await act(() => hook.approve("c3", false));
    expect(editTool).not.toHaveBeenCalled();
    expect(requests[1].messages[1].parts[0]).toMatchObject({
      state: "complete",
      approval: { approved: false },
      output: { applied: false },
    });
  });

  it("reports an unknown tool to the model as an error", async () => {
    replies.push([{ type: "tool-call", id: "c4", name: "missing", input: {} }]);
    replies.push([{ type: "text", delta: "Sorry." }]);
    await act(() => hook.send("Go"));
    expect(requests[1].messages[1].parts[0]).toMatchObject({
      state: "error",
      output: { error: 'There is no tool called "missing".' },
    });
  });

  it("shows a connection error and drops the empty reply", async () => {
    replies.push([{ type: "error", message: "The server said no." }]);
    await act(() => hook.send("Hello"));
    expect(hook.error?.message).toBe("The server said no.");
    expect(hook.messages.map((message) => message.role)).toEqual(["user"]);
  });
});

it("keeps the draft and selection until a fresh read succeeds", async () => {
  const sent = vi.fn();
  const currentDocument = vi.spyOn(domain, "toContext").mockReturnValue({ text: "Current text" });
  const chips = [
    { id: "selection", label: "clause", text: "sample", attributes: { kind: "selection" } },
  ];
  beforeSend.mockRejectedValueOnce(new Error("Could not read the current document"));
  await act(() => hook.send("Review", chips, sent));
  expect(requests).toHaveLength(0);
  expect(hook.messages).toEqual([]);
  expect(hook.error?.message).toContain("Could not read");
  expect(hook.isLoading).toBe(false);
  expect(sent).not.toHaveBeenCalled();
  expect(currentDocument).not.toHaveBeenCalled();
  await act(() => hook.send("Review", chips, sent));
  expect(requests[0].subject).toEqual({ text: "Current text" });
  expect(sent).toHaveBeenCalledOnce();
  expect(requests).toHaveLength(1);
  expect(JSON.stringify(requests[0].messages)).toContain("clause");
});

it("preserves the previous answer if regeneration cannot refresh the document", async () => {
  replies.push([{ type: "text", delta: "Original reply" }]);
  await act(() => hook.send("Review"));
  const previous = hook.messages;
  beforeSend.mockRejectedValueOnce(new Error("Read failed"));
  await act(() => hook.reload());
  expect(requests).toHaveLength(1);
  expect(hook.messages).toEqual(previous);
  await act(() => hook.reload());
  expect(requests).toHaveLength(2);
});

it("does not submit after a pending document read was cancelled", async () => {
  let resume!: () => void;
  beforeSend.mockImplementationOnce(
    () =>
      new Promise<[]>((resolve) => {
        resume = () => resolve([]);
      })
  );
  await act(async () => {
    const pending = hook.send("Review");
    hook.stop();
    resume();
    await pending;
  });
  expect(requests).toHaveLength(0);
});

it("keeps per-operation results from a declined tool without executing it", async () => {
  tools[1].rejectionOutput = vi.fn(() => ({ applied: false, appliedSeparately: [1] }));
  try {
    replies.push([{ type: "tool-call", id: "partial", name: "edit", input: {} }]);
    await act(() => hook.send("Review"));
    await act(() => hook.approve("partial", false));
    expect(editTool).not.toHaveBeenCalled();
    expect(tools[1].rejectionOutput).toHaveBeenCalledWith({ toolCallId: "partial" });
    expect(requests[1].messages[1].parts[0]).toMatchObject({
      output: { appliedSeparately: [1] },
    });
  } finally {
    delete tools[1].rejectionOutput;
  }
});

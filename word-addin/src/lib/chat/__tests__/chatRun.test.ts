import { describe, expect, it } from "vitest";
import {
  appendEvent,
  assistantMessage,
  findApproval,
  needsContinuation,
  throughLastUserMessage,
  updateToolCall,
  userMessage,
} from "@/lib/chat/chatRun";
import type { ChatMessage, ChatToolCallPart } from "@/lib/chat/chatTypes";

const call = (id: string, state: ChatToolCallPart["state"]): ChatToolCallPart => ({
  type: "tool-call",
  id,
  name: "tool",
  input: {},
  state,
});

describe("appendEvent", () => {
  it("joins text deltas into one part and starts a new part when the kind changes", () => {
    let message = assistantMessage();
    message = appendEvent(message, { type: "thinking", delta: "Let me " });
    message = appendEvent(message, { type: "thinking", delta: "see." });
    message = appendEvent(message, { type: "text", delta: "Hello" });
    message = appendEvent(message, { type: "text", delta: " there" });
    expect(message.parts).toEqual([
      { type: "thinking", content: "Let me see." },
      { type: "text", content: "Hello there" },
    ]);
  });

  it("adds a tool call as received, not yet run", () => {
    const message = appendEvent(assistantMessage(), {
      type: "tool-call",
      id: "c1",
      name: "read_document",
      input: {},
    });
    expect(message.parts).toEqual([
      { type: "tool-call", id: "c1", name: "read_document", input: {}, state: "input-complete" },
    ]);
  });
});

describe("needsContinuation", () => {
  const withCalls = (...parts: ChatToolCallPart[]): ChatMessage => ({
    ...assistantMessage(),
    parts,
  });

  it("is false for a reply without tool calls", () => {
    expect(needsContinuation(appendEvent(assistantMessage(), { type: "text", delta: "Hi" }))).toBe(
      false
    );
  });

  it("waits while any call is pending, and continues once every call has a result", () => {
    expect(
      needsContinuation(withCalls(call("a", "complete"), call("b", "approval-requested")))
    ).toBe(false);
    expect(needsContinuation(withCalls(call("a", "complete"), call("b", "error")))).toBe(true);
  });
});

describe("updateToolCall and findApproval", () => {
  it("changes the one call and finds it by its approval id", () => {
    const messages: ChatMessage[] = [
      userMessage("Edit it"),
      { ...assistantMessage(), parts: [call("a", "input-complete"), call("b", "input-complete")] },
    ];
    const updated = updateToolCall(messages, "b", (part) => ({
      ...part,
      state: "approval-requested",
      approval: { id: "b" },
    }));
    expect(updated[1].parts.map((part) => part.type === "tool-call" && part.state)).toEqual([
      "input-complete",
      "approval-requested",
    ]);
    expect(findApproval(updated, "b")?.call.id).toBe("b");
    expect(findApproval(updated, "a")).toBeUndefined();
  });
});

describe("throughLastUserMessage", () => {
  it("drops the replies after the last user message", () => {
    const first = userMessage("One");
    const second = userMessage("Two");
    const messages = [first, assistantMessage(), second, assistantMessage(), assistantMessage()];
    expect(throughLastUserMessage(messages)).toEqual([first, messages[1], second]);
  });
});

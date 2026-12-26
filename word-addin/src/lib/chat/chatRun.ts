import type { ChatEvent, ChatMessage, ChatPart, ChatToolCallPart } from "@/lib/chat/chatTypes";

//* The pure steps of a conversation turn: build the assistant's message from the events a
// connection streams, find the tool calls still to run, and tell whether a turn is settled
// so the next request can carry the tool results. useChatSession runs these.

let counter = 0;

/** An id unique within this page. */
export const newMessageId = (prefix = "m") =>
  `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}`;

export const userMessage = (text: string): ChatMessage => ({
  id: newMessageId("u"),
  role: "user",
  parts: [{ type: "text", content: text }],
});

export const assistantMessage = (): ChatMessage => ({
  id: newMessageId("a"),
  role: "assistant",
  parts: [],
});

/** The message with one streamed event added. Text and thinking deltas join the last part of their kind. */
export const appendEvent = (message: ChatMessage, event: ChatEvent): ChatMessage => {
  if (event.type === "error") return message;
  if (event.type === "tool-call") {
    const part: ChatToolCallPart = {
      type: "tool-call",
      id: event.id,
      name: event.name,
      input: event.input,
      state: "input-complete",
    };
    return { ...message, parts: [...message.parts, part] };
  }
  if (event.type === "text" && event.localOnly) {
    return {
      ...message,
      parts: [...message.parts, { type: "text", content: event.delta, localOnly: true }],
    };
  }
  const last = message.parts.at(-1);
  if (last && last.type === event.type && !(last.type === "text" && last.localOnly)) {
    const joined: ChatPart = { type: last.type, content: last.content + event.delta };
    return { ...message, parts: [...message.parts.slice(0, -1), joined] };
  }
  return { ...message, parts: [...message.parts, { type: event.type, content: event.delta }] };
};

export const toolCallsOf = (message: ChatMessage): ChatToolCallPart[] =>
  message.parts.filter((part): part is ChatToolCallPart => part.type === "tool-call");

/** True when every tool call in the message has a result: run, failed or rejected. */
export const isSettled = (message: ChatMessage) =>
  toolCallsOf(message).every((call) => call.state === "complete" || call.state === "error");

/** True when the message called tools and all of them have results, so the model is owed a reply. */
export const needsContinuation = (message: ChatMessage) =>
  message.role === "assistant" && toolCallsOf(message).length > 0 && isSettled(message);

/** The messages with one tool call changed, wherever it is. */
export const updateToolCall = (
  messages: ReadonlyArray<ChatMessage>,
  callId: string,
  patch: (call: ChatToolCallPart) => ChatToolCallPart
): ChatMessage[] =>
  messages.map((message) =>
    message.parts.some((part) => part.type === "tool-call" && part.id === callId)
      ? {
          ...message,
          parts: message.parts.map((part) =>
            part.type === "tool-call" && part.id === callId ? patch(part) : part
          ),
        }
      : message
  );

/** The tool call waiting for this approval, and the message it is in. */
export const findApproval = (messages: ReadonlyArray<ChatMessage>, approvalId: string) => {
  for (const message of messages)
    for (const call of toolCallsOf(message))
      if (
        (call.state === "approval-requested" || call.state === "unverified") &&
        call.approval?.id === approvalId
      )
        return { message, call };
  return undefined;
};

/** The conversation up to and including the last user message, for Regenerate. */
export const throughLastUserMessage = (messages: ReadonlyArray<ChatMessage>): ChatMessage[] => {
  const index = messages.map((message) => message.role).lastIndexOf("user");
  return index < 0 ? [] : messages.slice(0, index + 1);
};

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

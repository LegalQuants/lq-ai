import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  appendEvent,
  assistantMessage,
  findApproval,
  messageOf,
  needsContinuation,
  throughLastUserMessage,
  toolCallsOf,
  updateToolCall,
  userMessage,
} from "@/lib/chat/chatRun";
import {
  type ApplyResult,
  type ChatConnection,
  type ChatMessage,
  type ChatSettings,
  type ChatTool,
  type ChatToolCallPart,
  type ContextItemRef,
  type ReviewAction,
  toolSpecs,
} from "@/lib/chat/chatTypes";
import { withChips } from "@/lib/chat/composerChips";
import type { BeforeSend, ChatDomain, ComposerChip } from "@/components/chatPanel/chatPanelTypes";

//* Runs the conversation: sends the messages through the connection, adds what streams back,
// runs the tools the model calls, waits for the user on tools that need approval, and sends
// the tool results back for the model's next step. The pure steps are in lib/chat/chatRun.ts.

/** Model steps in one turn before the panel stops calling back. */
export const MAX_STEPS = 12;

type Options<T> = {
  domain: ChatDomain<T>;
  value: T;
  onChange: (next: T) => void;
  settings: ChatSettings;
  connection: ChatConnection;
  /** The context items to send with every request: the included, ready ones. */
  items?: ContextItemRef[];
  initialMessages?: ChatMessage[];
  beforeSend?: BeforeSend;
};

export const useChatSession = <T>({
  domain,
  value,
  onChange,
  settings,
  connection,
  items,
  initialMessages,
  beforeSend,
}: Options<T>) => {
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages ?? []);
  const [isLoading, setLoading] = useState(false);
  const [error, setError] = useState<Error | undefined>();

  // The loop is async and outlives renders, so it reads and writes the messages through a
  // ref, and reads the latest props through another.
  const current = useRef(messages);
  // Only the most recent submitted message can be regenerated. Its captured
  // inputs stay out of messages, tool results and serialized history.
  const lastTurn = useRef<{ id: string; regenerate: ChatConnection["send"] } | null>(null);
  const commit = useCallback((next: ChatMessage[]) => {
    current.current = next;
    setMessages(next);
  }, []);
  const live = useRef({ value, onChange, settings, domain, items, connection });
  live.current = { value, onChange, settings, domain, items, connection };
  // The ref is acquired before any await or state change. A second click in
  // the same browser task cannot slip through before the inert frame renders.
  const pending = useRef<AbortController | "review" | null>(null);
  const [isReviewing, setReviewing] = useState(false);
  const unverified = () =>
    current.current.flatMap(toolCallsOf).find((call) => call.state === "unverified");

  const tools = useMemo(
    () =>
      domain.createTools({
        get: () => live.current.value,
        apply: (next): ApplyResult => {
          const checked = live.current.domain.validate?.(next) ?? { ok: true };
          if (checked.ok) live.current.onChange(next);
          return checked;
        },
      }),
    [domain]
  );
  const toolsRef = useRef<ReadonlyArray<ChatTool>>(tools);
  toolsRef.current = tools;

  const patchCall = useCallback(
    (id: string, patch: (call: ChatToolCallPart) => ChatToolCallPart) =>
      commit(updateToolCall(current.current, id, patch)),
    [commit]
  );

  const execute = useCallback(
    async (call: ChatToolCallPart, tool: ChatTool, action?: ReviewAction) => {
      patchCall(call.id, (part) => ({ ...part, state: "executing" }));
      try {
        const output = await tool.execute(call.input, {
          toolCallId: call.id,
          ...(action !== undefined ? { action } : {}),
        });
        const state = tool.stateAfter?.(output) ?? "complete";
        patchCall(call.id, (part) => ({
          ...part,
          state,
          output,
          ...(state === "complete" && part.approval
            ? { approval: { ...part.approval, approved: true } }
            : {}),
        }));
      } catch (failure) {
        patchCall(call.id, (part) => ({
          ...part,
          state: "error",
          output: { error: messageOf(failure) },
        }));
      }
    },
    [patchCall]
  );

  /** Runs the message's new tool calls, or marks them as waiting for the user. */
  const runTools = useCallback(
    async (messageId: string) => {
      const message = current.current.find((item) => item.id === messageId);
      if (!message) return;
      for (const call of toolCallsOf(message)) {
        if (call.state !== "input-complete") continue;
        const tool = toolsRef.current.find((item) => item.name === call.name);
        if (!tool)
          patchCall(call.id, (part) => ({
            ...part,
            state: "error",
            output: { error: `There is no tool called "${call.name}".` },
          }));
        else if (tool.needsApproval) {
          live.current.domain.onProposal?.(call);
          patchCall(call.id, (part) => ({
            ...part,
            state: "approval-requested",
            approval: { id: call.id },
          }));
        } else await execute(call, tool);
      }
    },
    [execute, patchCall]
  );

  const run = useCallback(
    async (controller: AbortController, send: ChatConnection["send"], checkAccess?: () => void) => {
      for (let step = 0; step < MAX_STEPS; step++) {
        if (controller.signal.aborted) return;
        const { domain, value, settings, items, connection } = live.current;
        setLoading(true);
        setError(undefined);
        const request = {
          domainId: domain.id,
          messages: current.current,
          settings,
          subject: domain.toContext(value),
          items: items ?? [],
          tools: toolSpecs(toolsRef.current),
        };
        const reply = assistantMessage();
        commit([...current.current, reply]);
        const replace = (next: ChatMessage) =>
          commit(current.current.map((item) => (item.id === next.id ? next : item)));
        try {
          let message = reply;
          for await (const event of send(request, controller.signal, checkAccess)) {
            if (controller.signal.aborted) break;
            if (event.type === "error") throw new Error(event.message);
            message = appendEvent(message, event);
            replace(message);
          }
        } catch (failure) {
          if (!controller.signal.aborted)
            setError(failure instanceof Error ? failure : new Error(messageOf(failure)));
          // An empty reply says nothing; drop it.
          commit(current.current.filter((item) => item.id !== reply.id || item.parts.length > 0));
          return;
        }
        if (controller.signal.aborted) break;
        await runTools(reply.id);
        const settled = current.current.find((item) => item.id === reply.id);
        if (!settled || !needsContinuation(settled) || connection.continuesAfterTools === false)
          break;
      }
    },
    [commit, runTools]
  );

  const canContinue = useCallback(() => {
    if (pending.current) return false;
    if (!unverified()) return true;
    setError(new Error("Check the unverified change in Word before continuing."));
    return false;
  }, []);

  const prepare = useCallback(
    async (
      message: ChatMessage,
      submit: (chips: ReadonlyArray<ComposerChip>) => ChatMessage,
      regenerate = false
    ) => {
      if (!canContinue()) return;
      const controller = new AbortController();
      pending.current = controller;
      setLoading(true);
      setError(undefined);
      try {
        // Capture at the click, before Word yields control for its fresh read.
        const connection = live.current.connection;
        // Regenerate reuses the saved inputs, but belongs to this click's access window.
        const { checkAccess } = connection;
        checkAccess?.();
        const prepared = regenerate ? undefined : connection.prepare?.();
        const added = beforeSend
          ? await beforeSend({ messageCount: current.current.length, message })
          : [];
        if (controller.signal.aborted) return;
        checkAccess?.();
        if (regenerate) {
          const turn = lastTurn.current;
          if (connection.prepare && turn?.id !== message.id)
            throw new Error("This message’s inputs are no longer available. Send a new message.");
          submit(added);
          await run(controller, turn?.regenerate ?? connection.send, checkAccess);
        } else {
          const submitted = submit(added);
          lastTurn.current = prepared
            ? { id: submitted.id, regenerate: prepared.regenerate }
            : null;
          await run(controller, prepared?.send ?? connection.send, checkAccess);
        }
      } catch (failure) {
        if (!controller.signal.aborted) setError(new Error(messageOf(failure)));
      } finally {
        if (pending.current === controller) {
          pending.current = null;
          setLoading(false);
        }
      }
    },
    [beforeSend, canContinue, run]
  );

  // Prompt enhancement also sends a draft and can replace it on completion.
  const runEnhance = async (run: () => Promise<string | null>) => {
    if (pending.current || unverified()) return null;
    const controller = new AbortController();
    pending.current = controller;
    try {
      const result = await run();
      return controller.signal.aborted ? null : result;
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  };

  const send = useCallback(
    (text: string, chips: ReadonlyArray<ComposerChip> = [], onSent?: () => void) => {
      const trimmed = text.trim();
      if (!trimmed) return Promise.resolve();
      const message = userMessage(withChips(trimmed, chips));
      return prepare(message, (added) => {
        live.current.domain.onSubmit?.(message);
        const submitted = added.length
          ? userMessage(withChips(trimmed, [...added, ...chips]))
          : message;
        commit([...current.current, submitted]);
        onSent?.();
        return submitted;
      });
    },
    [commit, prepare]
  );

  const stop = useCallback(() => {
    if (!pending.current || pending.current === "review") return;
    pending.current.abort();
    pending.current = null;
    setLoading(false);
  }, []);

  const reload = useCallback(() => {
    const retained = throughLastUserMessage(current.current);
    const message = retained.at(-1);
    if (!message) return Promise.resolve();
    return prepare(
      message,
      () => {
        live.current.domain.discard?.(current.current.slice(retained.length), false);
        commit(retained);
        return message;
      },
      true
    );
  }, [commit, prepare]);

  const resetConversation = useCallback(() => {
    lastTurn.current = null;
    live.current.connection.clearDraft?.();
    live.current.domain.discard?.(current.current, true);
    commit([]);
    setError(undefined);
  }, [commit]);

  // A user clear must leave the review and its read-only recovery action intact.
  const clear = useCallback(() => {
    if (!canContinue()) return false;
    resetConversation();
    return true;
  }, [canContinue, resetConversation]);

  const approve = useCallback(
    async (approvalId: string, approved: boolean, action?: ReviewAction) => {
      if (pending.current) return;
      const found = findApproval(current.current, approvalId);
      if (!found) return;
      const { call, message } = found;
      const waiting = unverified();
      if (waiting && (waiting.id !== call.id || action !== "check" || !approved)) return;
      if (!waiting && action === "check") return;
      const tool = toolsRef.current.find((item) => item.name === call.name);
      pending.current = "review";
      setReviewing(true);
      setError(undefined);
      try {
        if (approved) {
          if (tool) await execute(call, tool, action);
        } else {
          patchCall(call.id, (part) => ({
            ...part,
            state: "complete",
            approval: { id: approvalId, approved: false },
            output: tool?.rejectionOutput?.({ toolCallId: call.id }) ?? {
              applied: false,
              message: "The user rejected it.",
            },
          }));
        }
      } finally {
        pending.current = null;
        setReviewing(false);
      }
      const settled = current.current.find((item) => item.id === message.id);
      if (
        settled &&
        needsContinuation(settled) &&
        live.current.connection.continuesAfterTools !== false
      ) {
        const controller = new AbortController();
        pending.current = controller;
        try {
          await run(controller, live.current.connection.send, live.current.connection.checkAccess);
        } finally {
          if (pending.current === controller) {
            pending.current = null;
            setLoading(false);
          }
        }
      }
    },
    [execute, patchCall, run]
  );

  // A different domain is a different conversation; never carry history across.
  const lastDomain = useRef(domain.id);
  useEffect(() => {
    if (lastDomain.current === domain.id) return;
    lastDomain.current = domain.id;
    stop();
    resetConversation();
  }, [domain.id, resetConversation, stop]);

  useEffect(
    () => () => {
      lastTurn.current = null;
      if (pending.current !== "review") pending.current?.abort();
    },
    []
  );

  return {
    messages,
    isLoading,
    isReviewing,
    error,
    send,
    stop,
    reload,
    clear,
    approve,
    runEnhance,
  };
};

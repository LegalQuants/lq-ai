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
  toolSpecs,
} from "@/lib/chat/chatTypes";
import { withChips } from "@/lib/chat/composerChips";
import type { ChatDomain, ComposerChip } from "@/components/chatPanel/chatPanelTypes";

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
  beforeSend?: (context: { messageCount: number }) => Promise<ReadonlyArray<ComposerChip>>;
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
  const commit = useCallback((next: ChatMessage[]) => {
    current.current = next;
    setMessages(next);
  }, []);
  const live = useRef({ value, onChange, settings, domain, items, connection });
  live.current = { value, onChange, settings, domain, items, connection };
  const abort = useRef<AbortController | null>(null);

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
    async (call: ChatToolCallPart, tool: ChatTool) => {
      patchCall(call.id, (part) => ({ ...part, state: "executing" }));
      try {
        const output = await tool.execute(call.input, { toolCallId: call.id });
        patchCall(call.id, (part) => ({ ...part, state: "complete", output }));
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
        else if (tool.needsApproval)
          patchCall(call.id, (part) => ({
            ...part,
            state: "approval-requested",
            approval: { id: call.id },
          }));
        else await execute(call, tool);
      }
    },
    [execute, patchCall]
  );

  const run = useCallback(async () => {
    for (let step = 0; step < MAX_STEPS; step++) {
      const { domain, value, settings, items, connection } = live.current;
      const controller = new AbortController();
      abort.current = controller;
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
        for await (const event of connection.send(request, controller.signal)) {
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
        setLoading(false);
        return;
      } finally {
        if (abort.current === controller) abort.current = null;
      }
      if (controller.signal.aborted) break;
      await runTools(reply.id);
      const settled = current.current.find((item) => item.id === reply.id);
      if (!settled || !needsContinuation(settled) || connection.continuesAfterTools === false)
        break;
    }
    setLoading(false);
  }, [commit, runTools]);

  // A failed document read must leave the draft, chips and previous answer intact.
  // Stop, clear and unmount can also invalidate a read while Word is responding.
  const prepare = useCallback(
    async (submit: (chips: ReadonlyArray<ComposerChip>) => void) => {
      if (abort.current) return;
      if (beforeSend) {
        const controller = new AbortController();
        abort.current = controller;
        setLoading(true);
        setError(undefined);
        let chips: ReadonlyArray<ComposerChip>;
        try {
          chips = await beforeSend({ messageCount: current.current.length });
        } catch (failure) {
          if (!controller.signal.aborted) {
            setError(new Error(messageOf(failure)));
            setLoading(false);
          }
          return;
        } finally {
          if (abort.current === controller) abort.current = null;
        }
        if (controller.signal.aborted) return;
        submit(chips);
      } else {
        submit([]);
      }
      await run();
    },
    [beforeSend, run]
  );

  const send = useCallback(
    (text: string, chips: ReadonlyArray<ComposerChip> = [], onSent?: () => void) => {
      const trimmed = text.trim();
      if (!trimmed) return Promise.resolve();
      return prepare((added) => {
        commit([...current.current, userMessage(withChips(trimmed, [...added, ...chips]))]);
        onSent?.();
      });
    },
    [commit, prepare]
  );

  const stop = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    setLoading(false);
  }, []);

  const reload = useCallback(
    () => prepare(() => commit(throughLastUserMessage(current.current))),
    [commit, prepare]
  );

  const clear = useCallback(() => {
    stop();
    commit([]);
    setError(undefined);
  }, [commit, stop]);

  /** The user's answer to a tool that needs approval. The model hears it once every call in the turn has a result. */
  const approve = useCallback(
    async (approvalId: string, approved: boolean) => {
      const found = findApproval(current.current, approvalId);
      if (!found) return;
      const { call, message } = found;
      const tool = toolsRef.current.find((item) => item.name === call.name);
      if (approved) {
        patchCall(call.id, (part) => ({ ...part, approval: { id: approvalId, approved: true } }));
        if (tool) await execute(call, tool);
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
      const settled = current.current.find((item) => item.id === message.id);
      if (
        settled &&
        needsContinuation(settled) &&
        live.current.connection.continuesAfterTools !== false
      )
        await run();
    },
    [execute, patchCall, run]
  );

  // A different domain is a different conversation; never carry history across.
  const lastDomain = useRef(domain.id);
  useEffect(() => {
    if (lastDomain.current === domain.id) return;
    lastDomain.current = domain.id;
    clear();
  }, [domain.id, clear]);

  useEffect(() => () => abort.current?.abort(), []);

  return { messages, isLoading, error, send, stop, reload, clear, approve };
};

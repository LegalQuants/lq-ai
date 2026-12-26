import type { Approve } from "./chatPanelTypes";
import React, { useState } from "react";
import {
  ActionIcon,
  Box,
  CopyButton,
  Collapse,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import { Icon } from "@/components/Icon";
import { ChatMarkdown } from "@/components/chatPanel/ChatMarkdown";
import { renderChips, renderDefaultChip } from "@/components/chatPanel/ChatChip";
import { sentChipView } from "@/lib/chat/chatChips";
import { splitChips } from "@/lib/chat/composerChips";
import type {
  ChatMessage,
  RenderChip,
  ToolPreviewProps,
} from "@/components/chatPanel/chatPanelTypes";
import { ToolCallCard, type ToolCallPartView } from "@/components/chatPanel/ToolCallCard";

type Part = ChatMessage["parts"][number];

const textOf = (message: ChatMessage) =>
  message.parts
    .map((part) => (part.type === "text" ? part.content : ""))
    .filter(Boolean)
    .join("\n\n");

const ThinkingBlock: React.FC<{ text: string; live: boolean }> = ({ text, live }) => {
  const [open, setOpen] = useState(false);
  return (
    <Box my={4}>
      <UnstyledButton onClick={() => setOpen((o) => !o)}>
        <Group gap={6} c="dimmed">
          {live ? <Loader size={12} type="dots" /> : <Icon.Thinking size={14} />}
          <Text size="xs">{live ? "Thinking" : "Thought process"}</Text>
          {open ? <Icon.ChevronDown size={12} /> : <Icon.ChevronRight size={12} />}
        </Group>
      </UnstyledButton>
      <Collapse expanded={open}>
        <Text
          size="xs"
          c="dimmed"
          mt={4}
          pl="sm"
          style={{
            whiteSpace: "pre-wrap",
            borderLeft: "2px solid var(--mantine-color-default-border)",
          }}
        >
          {text}
        </Text>
      </Collapse>
    </Box>
  );
};

type Props<T> = {
  message: ChatMessage;
  value: T;
  /** True only for the assistant message currently being written. */
  streaming: boolean;
  /** True for the final assistant message: the only one that may be regenerated. */
  canReload: boolean;
  previews?: Record<string, (props: ToolPreviewProps<T>) => React.ReactNode>;
  onReload?: () => void;
  onApprove?: Approve;
  extras?: React.ReactNode;
  renderChip?: RenderChip;
  /** Show Copy under a finished reply. */
  canCopy?: boolean;
};

// Visual language borrowed from assistant-ui: the user's words sit in a muted
// right-aligned bubble, the assistant's reply is unframed text on the page, and
// the small action bar under a reply only appears once it has finished.
const ChatMessageViewInner = <T,>({
  message,
  value,
  streaming,
  canReload,
  previews,
  onReload,
  onApprove,
  extras,
  renderChip = renderDefaultChip,
  canCopy = true,
}: Props<T>) => {
  if (message.role === "user") {
    // Chips the message carried are shown as chips again, not as their tags.
    const { chips, text } = splitChips(textOf(message));
    return (
      <Stack gap={2} align="flex-end">
        {chips.length > 0 && (
          <Group gap={4} justify="flex-end" maw="85%">
            {renderChips(chips.map(sentChipView), renderChip)}
          </Group>
        )}
        <Paper
          bg="var(--mantine-color-gray-light)"
          px="sm"
          py={4}
          maw="85%"
          style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
        >
          <Text size="sm">{text}</Text>
        </Paper>
      </Stack>
    );
  }

  const lastPart = message.parts.at(-1);
  const copyText = textOf(message);

  const render = (part: Part, index: number) => {
    switch (part.type) {
      case "text":
        return part.content ? <ChatMarkdown key={index}>{part.content}</ChatMarkdown> : null;
      case "thinking":
        return (
          <ThinkingBlock key={index} text={part.content} live={streaming && part === lastPart} />
        );
      case "tool-call": {
        const call = part as ToolCallPartView;
        const preview = previews?.[call.name]?.({
          toolName: call.name,
          toolCallId: call.id,
          awaitingApproval: call.state === "approval-requested",
          onApplyOne: (row) => onApprove?.(call.id, true, row),
          output: call.output,
          complete: call.state === "complete" || call.state === "error",
          input: call.input,
          value,
        });
        return (
          <ToolCallCard
            key={call.id}
            part={call}
            preview={preview}
            onApprove={onApprove ?? (() => undefined)}
          />
        );
      }
      default:
        // tool-result and activity parts carry nothing a person reads; the
        // matching tool-call card already shows the outcome.
        return null;
    }
  };

  return (
    <Stack gap={4}>
      {message.parts.map(render)}
      {streaming && !message.parts.length && <Loader size="xs" type="dots" />}
      {extras}
      {!streaming && (
        <Group gap={2}>
          {canCopy && copyText && (
            <CopyButton value={copyText}>
              {({ copied, copy }) => (
                <Tooltip label={copied ? "Copied" : "Copy"} withArrow>
                  <ActionIcon
                    aria-label="Copy message"
                    variant="subtle"
                    color="gray"
                    size={30}
                    onClick={copy}
                  >
                    {copied ? <Icon.Check size={12} /> : <Icon.Copy size={14} />}
                  </ActionIcon>
                </Tooltip>
              )}
            </CopyButton>
          )}
          {canReload && (
            <Tooltip label="Regenerate" withArrow>
              <ActionIcon
                aria-label="Regenerate response"
                variant="subtle"
                color="gray"
                size={30}
                onClick={onReload}
              >
                <Icon.Refresh size={14} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      )}
    </Stack>
  );
};

export const ChatMessageView = React.memo(ChatMessageViewInner) as typeof ChatMessageViewInner;

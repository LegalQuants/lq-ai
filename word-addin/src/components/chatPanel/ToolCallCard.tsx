import type { Approve } from "./chatPanelTypes";
import type React from "react";
import { Badge, Button, Code, Group, Paper, Stack, Text } from "@mantine/core";
import { Icon } from "@/components/Icon";
import type { ChatMessage } from "@/components/chatPanel/chatPanelTypes";

export type ToolCallPartView = Extract<ChatMessage["parts"][number], { type: "tool-call" }>;

const humanise = (name: string) =>
  name.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

type Status = { label: string; color: string };

// One place that turns TanStack's tool-call lifecycle into words, so the card and
// any future list view agree. Order matters: a denial arrives as a "complete"
// call, so it is checked before the generic complete case.
// ADR 0045: no success hue; only a failure is red.
const statusOf = (part: ToolCallPartView): Status => {
  if (part.state === "unverified") return { label: "Unverified", color: "gray" };
  if (part.state === "approval-requested") return { label: "Awaiting approval", color: "gray" };
  if (part.state === "error") return { label: "Failed", color: "red" };
  if (part.state === "complete") {
    // A tool that changes nothing (one that only shows the user something) names its own.
    const output = part.output as
      { applied?: boolean; statusLabel?: string; statusColor?: string } | undefined;
    if (output?.statusLabel)
      return { label: output.statusLabel, color: output.statusColor ?? "gray" };
    if (part.approval?.approved === false) return { label: "Rejected", color: "gray" };
    return output?.applied === false
      ? { label: "Not applied", color: "red" }
      : { label: "Applied", color: "ink" };
  }
  return { label: "Working", color: "gray" };
};

type Props = {
  part: ToolCallPartView;
  /** Domain-specific body, e.g. a before/after diff. Falls back to the raw input. */
  preview?: React.ReactNode;
  onApprove: Approve;
};

// A tool call as an inline card. The approval buttons are the whole point for
// proposal tools: the model never changes the business object itself, the user
// does, by pressing Apply.
export const ToolCallCard: React.FC<Props> = ({ part, preview, onApprove }) => {
  const status = statusOf(part);
  const approvalId = part.state === "approval-requested" ? part.approval?.id : undefined;
  const result = part.output as { message?: unknown; applied?: boolean } | undefined;
  const explain =
    part.state !== "executing" &&
    part.approval?.approved !== false &&
    typeof result?.message === "string"
      ? result.message
      : null;

  return (
    <Paper withBorder radius="lg" p="xs" my={4} bg="var(--lq-raised)">
      <Stack gap={6}>
        <Group justify="space-between" gap={6}>
          <Group gap="xs" wrap="nowrap">
            <Icon.ToolCall size={16} />
            <Text size="sm" fw={600}>
              {part.name === "propose_document_edits" ? "Proposed edits" : humanise(part.name)}
            </Text>
          </Group>
          <Badge size="sm" variant="light" color={status.color} role="status">
            {status.label}
          </Badge>
        </Group>

        {preview ??
          (part.input !== undefined && (
            <Code block fz="xs">
              {JSON.stringify(part.input, null, 2)}
            </Code>
          ))}
        {explain && (
          <Text size="sm" role="alert" style={{ overflowWrap: "anywhere" }}>
            {explain}
          </Text>
        )}

        {part.state === "unverified" && part.approval && (
          <Button variant="default" onClick={() => onApprove(part.approval!.id, true, "check")}>
            Check again
          </Button>
        )}
        {approvalId && (
          <Group gap="xs" justify="flex-end">
            <Button size="sm" variant="default" onClick={() => onApprove(approvalId, false)}>
              Reject
            </Button>
            <Button size="sm" onClick={() => onApprove(approvalId, true)}>
              Apply
            </Button>
          </Group>
        )}
      </Stack>
    </Paper>
  );
};

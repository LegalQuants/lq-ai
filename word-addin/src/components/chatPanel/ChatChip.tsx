import type * as React from "react";
import { Fragment } from "react";
import {
  ActionIcon,
  Box,
  CloseButton,
  Group,
  Loader,
  Paper,
  Text,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import { Icon } from "@/components/Icon";
import type { ChatChipView, ContextItem, RenderChip } from "@/components/chatPanel/chatPanelTypes";
import { formatTokens, iconFor } from "@/components/chatPanel/contextItemDisplay";

//* The panel's chip, for every place it shows one (ChatChipView). A parent that wants its own
// passes `renderChip` to ChatPanel and can fall back to this one for the places it doesn't
// change. An item (a document, a file) is a bordered box with its icon, size and the
// leave-out and remove buttons; a composer chip is tinted, so a chip the parent put in on its
// own (a Word selection) is noticed before the message goes.

const ItemIcon: React.FC<{ item: ContextItem; status: ChatChipView["status"] }> = ({
  item,
  status,
}) => {
  if (status === "processing") return <Loader size={12} />;
  if (status === "error") return <Icon.Error size={14} color="var(--mantine-color-red-6)" />;
  const FileIcon = iconFor(item);
  return <FileIcon size={14} />;
};

const RemoveButton: React.FC<{ label: string; onRemove: () => void }> = ({ label, onRemove }) => (
  <Tooltip label="Remove from this chat" withArrow>
    <ActionIcon
      variant="subtle"
      color="gray"
      size="xs"
      aria-label={`Remove ${label}`}
      // Keeps the composer's focus, so the user can carry on typing.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onRemove}
    >
      <Icon.Cross size={10} />
    </ActionIcon>
  </Tooltip>
);

type ChipProps = Omit<ChatChipView, "key">;

const ItemChip: React.FC<ChipProps & { item: ContextItem }> = ({
  item,
  label,
  detail,
  status,
  tokens,
  excluded,
  onOpen,
  onToggle,
  onRemove,
}) => {
  const body = (
    <Group gap={4} wrap="nowrap">
      <ItemIcon item={item} status={status} />
      <Text size="xs" maw={200} truncate td={excluded ? "line-through" : undefined}>
        {label}
      </Text>
      {tokens !== undefined && (
        <Text size="xs" c="dimmed">
          {formatTokens(tokens)}
        </Text>
      )}
    </Group>
  );

  return (
    <Paper withBorder px={6} py={2} style={{ opacity: excluded ? 0.55 : 1 }}>
      <Group gap={4} wrap="nowrap">
        <Tooltip label={detail} disabled={!detail} withArrow>
          {onOpen ? (
            <UnstyledButton onClick={onOpen} aria-label={`Open ${label}`}>
              {body}
            </UnstyledButton>
          ) : (
            <Box>{body}</Box>
          )}
        </Tooltip>
        {onToggle && (
          <Tooltip label={excluded ? "Include in this chat" : "Leave out of this chat"} withArrow>
            <ActionIcon
              variant="subtle"
              color="gray"
              size="xs"
              aria-label={excluded ? `Include ${label}` : `Leave out ${label}`}
              aria-pressed={!excluded}
              onClick={onToggle}
            >
              {excluded ? <Icon.ViewOff size={12} /> : <Icon.View size={12} />}
            </ActionIcon>
          </Tooltip>
        )}
        {onRemove && <RemoveButton label={label} onRemove={onRemove} />}
      </Group>
    </Paper>
  );
};

const TextChip: React.FC<ChipProps> = ({ label, detail, tone, onOpen, onRemove }) => {
  const warning = tone === "warning";
  // ADR 0045: a warning is neutral ink with the warning icon, not a hue.
  const background = warning ? "var(--mantine-color-gray-1)" : "var(--mantine-color-default)";
  const text = (
    <Group gap={4} wrap="nowrap" miw={0}>
      {warning && <Icon.Warning size={12} aria-hidden style={{ flex: "none" }} />}
      <Text size="xs" truncate>
        {label}
      </Text>
    </Group>
  );
  return (
    <Tooltip
      label={detail ?? label}
      disabled={!detail && label.length < 40}
      multiline
      maw={280}
      withArrow
      openDelay={300}
    >
      <Group
        gap={2}
        wrap="nowrap"
        pl={6}
        pr={onRemove ? 0 : 6}
        maw="100%"
        style={{
          borderRadius: "var(--mantine-radius-sm)",
          border: "1px solid var(--mantine-color-default-border)",
          background,
        }}
      >
        {onOpen ? (
          <UnstyledButton onClick={onOpen} aria-label={`Open ${label}`} miw={0}>
            {text}
          </UnstyledButton>
        ) : (
          text
        )}
        {onRemove && (
          <CloseButton
            size="xs"
            onClick={onRemove}
            aria-label={`Remove ${label}`}
            onMouseDown={(event) => event.preventDefault()}
          />
        )}
      </Group>
    </Tooltip>
  );
};

export const ChatChip: React.FC<ChipProps> = (view) =>
  view.item ? <ItemChip {...view} item={view.item} /> : <TextChip {...view} />;

/** The default for `renderChip`. */
export const renderDefaultChip: RenderChip = ({ key, ...view }) => <ChatChip key={key} {...view} />;

/** Each chip drawn by `renderChip`, keyed here so a custom renderer needn't set keys. */
export const renderChips = (chips: ReadonlyArray<ChatChipView>, renderChip: RenderChip) =>
  chips.map((chip) => <Fragment key={chip.key}>{renderChip(chip)}</Fragment>);

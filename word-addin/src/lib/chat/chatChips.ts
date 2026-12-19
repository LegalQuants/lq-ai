import type { ChatChipView, ComposerChip, ContextItem, SentChip } from "@/lib/chat/chatTypes";

// How each thing the panel shows as a chip becomes a ChatChipView. Pure, so what a chip
// may do in each place is decided here and can be tested without rendering.

type ItemHandlers = {
  excluded: ReadonlySet<string>;
  /** Absent when leaving items out is switched off. */
  onToggle?: (id: string) => void;
  onOpen?: (item: ContextItem) => void;
  /** Absent when this item can't be removed. */
  onRemove?: (item: ContextItem) => void;
};

export const itemChipView = (
  item: ContextItem,
  place: "tray" | "thread",
  { excluded, onToggle, onOpen, onRemove }: ItemHandlers
): ChatChipView => ({
  key: item.id,
  place,
  label: item.label,
  detail: item.status === "error" ? (item.error ?? "Failed to load") : item.detail,
  status: item.status,
  tokens: item.tokens,
  item,
  excluded: excluded.has(item.id),
  onOpen: onOpen && item.openable !== false ? () => onOpen(item) : undefined,
  onToggle: onToggle ? () => onToggle(item.id) : undefined,
  onRemove: onRemove ? () => onRemove(item) : undefined,
});

export const composerChipView = (
  chip: ComposerChip,
  onRemove?: (id: string) => void
): ChatChipView => ({
  key: chip.id,
  place: "composer",
  label: chip.label,
  detail: chip.detail,
  tone: chip.tone,
  chip,
  onRemove: onRemove ? () => onRemove(chip.id) : undefined,
});

/** A chip in a sent message: shown again, and never removable, since it was sent. */
export const sentChipView = (chip: SentChip, index: number): ChatChipView => ({
  key: `sent-${index}`,
  place: "message",
  label: chip.label,
  detail: chip.text,
  chip,
});

/**
 * Whether the user may remove an item. A file they added always; a parent's item only when
 * the parent handles removal and hasn't marked the item as fixed.
 */
export const canRemoveItem = (item: ContextItem, parentRemoves: boolean) =>
  item.source === "user" || (parentRemoves && item.removable !== false);

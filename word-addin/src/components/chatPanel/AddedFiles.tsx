import { Group, Stack, Text } from "@mantine/core";
import type { ChatChipView, RenderChip } from "@/components/chatPanel/chatPanelTypes";
import { renderChips, renderDefaultChip } from "@/components/chatPanel/ChatChip";

type Props = {
  /** One per file added at this point in the conversation (itemChipView). */
  chips: ReadonlyArray<ChatChipView>;
  renderChip?: RenderChip;
};

// Files the user added, shown in the conversation at the point they were added,
// the way a message would be, and on the user's side of it. A file is part of what
// was said, so it belongs in the transcript and not in a strip above the input.
export const AddedFiles = ({ chips, renderChip = renderDefaultChip }: Props) => (
  <Stack gap={2} align="flex-end">
    <Text size="xs" c="dimmed">
      {chips.length === 1 ? "You added a file" : `You added ${chips.length} files`}
    </Text>
    <Group gap={4} justify="flex-end">
      {renderChips(chips, renderChip)}
    </Group>
  </Stack>
);

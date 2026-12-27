import type React from "react";
import { Box, Group, Text } from "@mantine/core";
import type { ChatChipView, RenderChip } from "@/components/chatPanel/chatPanelTypes";
import { renderChips, renderDefaultChip } from "@/components/chatPanel/ChatChip";
import { formatTokens } from "@/components/chatPanel/contextItemDisplay";

type Props = {
  /** One per item the parent put in the chat (itemChipView). */
  chips: ReadonlyArray<ChatChipView>;
  renderChip?: RenderChip;
};

// What the parent has put in the room. Everything is in by default and the user
// can leave an item out, which keeps it listed but stops it being sent.
export const ContextTray: React.FC<Props> = ({ chips, renderChip = renderDefaultChip }) => {
  const included = chips.filter((chip) => !chip.excluded);
  const tokens = included.reduce((sum, chip) => sum + (chip.tokens ?? 0), 0);

  return (
    <Box>
      <Text size="xs" c="dimmed" mb={2}>
        In this chat: {included.length} of {chips.length}
        {tokens > 0 ? ` · about ${formatTokens(tokens)} tokens` : ""}
      </Text>
      <Group gap={4}>{renderChips(chips, renderChip)}</Group>
    </Box>
  );
};

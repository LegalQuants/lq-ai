import type * as React from "react";
import { Group } from "@mantine/core";
import type { ChatChipView, RenderChip } from "@/components/chatPanel/chatPanelTypes";
import { renderChips, renderDefaultChip } from "@/components/chatPanel/ChatChip";

type Props = {
  chips: ReadonlyArray<ChatChipView>;
  renderChip?: RenderChip;
};

// The chips attached to the next message, above the composer's text.
export const ComposerChips: React.FC<Props> = ({ chips, renderChip = renderDefaultChip }) =>
  chips.length ? (
    <Group gap={4} px={6} pt={6}>
      {renderChips(chips, renderChip)}
    </Group>
  ) : null;

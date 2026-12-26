import { useCallback, useMemo } from "react";
import type { BeforeSend } from "@/components/chatPanel/chatPanelTypes";
import { Box } from "@mantine/core";
import { ChatPanel, type ChatPanelProps } from "@/components/chatPanel/ChatPanel";
import { useLiveDocument } from "@/features/addinChat/useLiveDocument";
import { useRevisionAuthor } from "@/features/addinChat/useRevisionAuthor";
import {
  type LiveDocumentExtension,
  withLiveDocument,
} from "@/features/addinChat/withLiveDocument";

//* ChatPanel<T> in the Word add-in: everything ChatPanel does, plus the open document, which
// it reads and edits as tracked changes. The parent passes its own domain and the id of the
// server handler that adds the document tools to it; every ChatPanel prop goes through. The
// document is read as each message goes and sent whole with every request. What the user
// selects in Word is attached to the next message as a chip (useSelectionChip), ahead of the
// parent's chips.

export type AddinChatPanelProps<T> = ChatPanelProps<T> & {
  /** The server handler that knows the document tools (withLiveDocument). */
  documentDomainId: string;
  /** The login that passed the protected access check still owns this pane. */
  isCurrentLogin: () => boolean;
  /** More document tools; a module constant, so the domain isn't rebuilt each render. */
  extensions?: ReadonlyArray<LiveDocumentExtension>;
  /** Put what the user selects in Word into the composer as a chip. On unless false. */
  selectionChip?: boolean | "changes-only";
  /** Who tracked changes are made as. Defaults to the signed-in user's name or email. */
  author?: string;
};

export const AddinChatPanel = <T,>({
  documentDomainId,
  isCurrentLogin,
  extensions,
  selectionChip = true,
  author: authorProp,
  domain,
  blocked,
  composerChips,
  onRemoveComposerChip,
  beforeSend,
  ...rest
}: AddinChatPanelProps<T>) => {
  const signedIn = useRevisionAuthor();
  const author = authorProp?.trim() || signedIn;
  const live = useLiveDocument({ author, selectionChip, isCurrentLogin });
  const documentDomain = useMemo(
    () => withLiveDocument(documentDomainId, domain, live.document, extensions),
    [documentDomainId, domain, live.document, extensions]
  );

  const chips = useMemo(
    () => [...(live.selectionChip ? [live.selectionChip] : []), ...(composerChips ?? [])],
    [live.selectionChip, composerChips]
  );
  const selectionChipId = live.selectionChip?.id;
  const { removeSelectionChip, beforeSend: readBeforeSend } = live;
  const removeChip = useCallback(
    (id: string) => {
      if (id === selectionChipId) removeSelectionChip();
      else onRemoveComposerChip?.(id);
    },
    [selectionChipId, removeSelectionChip, onRemoveComposerChip]
  );
  const send = useCallback<BeforeSend>(
    async (context) => [
      ...(await readBeforeSend(context.message)),
      ...((await beforeSend?.(context)) ?? []),
    ],
    [readBeforeSend, beforeSend]
  );

  return (
    <Box h="100%" style={{ display: "flex", flexDirection: "column" }}>
      <Box style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <ChatPanel
          {...rest}
          domain={documentDomain}
          // The parent's reason first: the document can't be read until it's ready either way.
          blocked={blocked ?? live.blocked}
          composerChips={chips}
          onRemoveComposerChip={removeChip}
          beforeSend={send}
        />
      </Box>
    </Box>
  );
};

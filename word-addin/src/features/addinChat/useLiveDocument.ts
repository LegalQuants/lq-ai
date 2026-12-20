import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChatBlock } from "@/components/chatPanel/chatPanelTypes";
import type { PinnedSelection } from "@/lib/liveDocument/selection";
import { type LiveDocumentSnapshot, toCommentedSnapshot } from "@/lib/liveDocument/snapshot";
import { readActiveWordForEditing } from "@/word/WordDocx";
import { useSelectionChip } from "@/features/addinChat/useSelectionChip";

//* The open document, as a chat that edits it sees it: the snapshot (read as each message
// goes and after each tool), the selections the composer has attached, and who edits are
// made as. The tools reach it through `document`, a handle that doesn't change between
// renders, so the domain built from it isn't rebuilt either.

/** What the document tools work with. Every getter reads the latest value. */
export type LiveDocument = {
  current: () => LiveDocumentSnapshot;
  /** Reads the document again, keeping the ids the model knows, and stores the result. */
  read: () => Promise<LiveDocumentSnapshot>;
  selections: Map<string, PinnedSelection>;
  author: () => string;
};

/** The open document, with the ids the model knows carried over from `previous`. */
const readLiveDocument = async (previous: LiveDocumentSnapshot) =>
  toCommentedSnapshot(await readActiveWordForEditing(), previous);

type Options = {
  /** Who tracked changes are made as; read when an edit is applied. */
  author: string;
  /** Watch the selection in Word and offer it as a composer chip. */
  selectionChip?: boolean;
};

export const useLiveDocument = ({ author, selectionChip = true }: Options) => {
  const [snapshot, setSnapshot] = useState<LiveDocumentSnapshot>({ paragraphs: [] });
  const snapshotRef = useRef(snapshot);
  const authorRef = useRef(author);
  authorRef.current = author;
  const [blocked, setBlocked] = useState<ChatBlock | null>({ message: "Reading the document" });
  const [selections] = useState(() => new Map<string, PinnedSelection>());

  const store = useCallback((next: LiveDocumentSnapshot) => {
    snapshotRef.current = next;
    setSnapshot(next);
    return next;
  }, []);

  const document = useMemo<LiveDocument>(
    () => ({
      current: () => snapshotRef.current,
      read: async () => store(await readLiveDocument(snapshotRef.current)),
      selections,
      author: () => authorRef.current,
    }),
    [store, selections]
  );

  useEffect(() => {
    document
      .read()
      .then(() => setBlocked(null))
      .catch((error) =>
        setBlocked({
          message: "Could not read the document",
          detail: error instanceof Error ? error.message : String(error),
        })
      );
  }, [document]);

  // Each message reads the document first, so the request carries it as it is now. The
  // document goes in the request's subject, not in a chip, so this adds no chips.
  const beforeSend = useCallback(async () => {
    try {
      await document.read();
      return [];
    } catch {
      throw new Error(
        "Could not read the current Word document. Nothing was sent. Please try again."
      );
    }
  }, [document]);

  const selection = useSelectionChip(snapshot, selections, selectionChip);

  return {
    document,
    snapshot,
    blocked,
    beforeSend,
    selectionChip: selection.chip,
    removeSelectionChip: selection.remove,
  };
};

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChatBlock, ChatMessage } from "@/components/chatPanel/chatPanelTypes";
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
  canAccess: () => boolean;
  current: () => LiveDocumentSnapshot;
  /** Reads the document again, keeping the ids the model knows, and stores the result. */
  read: () => Promise<LiveDocumentSnapshot>;
  selections: Map<string, PinnedSelection>;
  author: () => string;
  clearSelection?: () => void;
  retainSelection?: (message: ChatMessage) => void;
};

/** The open document, with the ids the model knows carried over from `previous`. */
const readLiveDocument = async (previous: LiveDocumentSnapshot, canAccess: () => boolean) =>
  toCommentedSnapshot(await readActiveWordForEditing(canAccess), previous);

type Options = {
  isCurrentLogin: () => boolean;
  /** Who tracked changes are made as; read when an edit is applied. */
  author: string;
  /** Watch the selection in Word and offer it as a composer chip. */
  selectionChip?: boolean | "changes-only";
};

export const useLiveDocument = ({ author, selectionChip = true, isCurrentLogin }: Options) => {
  const [snapshot, setSnapshot] = useState<LiveDocumentSnapshot>({ paragraphs: [] });
  const snapshotRef = useRef(snapshot);
  const mounted = useRef(true);
  const canAccess = useCallback(() => mounted.current && isCurrentLogin(), [isCurrentLogin]);
  // Keep the document and its review map stable across a protected renewal.
  // Each operation captures the guard it started with, so an old Office
  // callback cannot become authorized again when the pane resumes.
  const access = useRef(canAccess);
  access.current = canAccess;
  const readNumber = useRef(0);
  const [attempt, setAttempt] = useState(0);
  const authorRef = useRef(author);
  authorRef.current = author;
  const [blocked, setBlocked] = useState<ChatBlock | null>({ message: "Reading the document" });
  const [selections] = useState(() => new Map<string, PinnedSelection>());

  const store = useCallback((next: LiveDocumentSnapshot) => {
    snapshotRef.current = next;
    setSnapshot(next);
    return next;
  }, []);

  const { chip, remove, validate, clear, retain } = useSelectionChip(
    snapshot,
    selections,
    canAccess,
    selectionChip
  );
  const document = useMemo<LiveDocument>(
    () => ({
      get canAccess() {
        return access.current;
      },
      current: () => snapshotRef.current,
      read: async () => {
        const permitted = access.current;
        if (!permitted()) throw new Error("The document pane closed or the account changed.");
        const number = ++readNumber.current;
        const next = await readLiveDocument(snapshotRef.current, permitted);
        if (!permitted() || readNumber.current !== number)
          throw new Error("The document read was cancelled.");
        return store(next);
      },
      selections,
      author: () => authorRef.current,
      clearSelection: clear,
      retainSelection: retain,
    }),
    [store, selections, clear, retain]
  );

  useEffect(() => {
    let active = true;
    mounted.current = true;
    setBlocked({ message: "Reading the document" });
    void document.read().then(
      () => {
        if (active) setBlocked(null);
      },
      (error) => {
        if (active)
          setBlocked({
            message: "Could not read the document",
            detail: error instanceof Error ? error.message : String(error),
            retry: () => setAttempt((n) => n + 1),
          });
      }
    );
    return () => {
      active = false;
      mounted.current = false;
    };
  }, [document, attempt]);

  // Each message reads the document first, so the request carries it as it is now. The
  // document goes in the request's subject, not in a chip, so this adds no chips.
  const beforeSend = useCallback(
    async (message: ChatMessage) => {
      if (!canAccess())
        throw new Error("Access expired before sending. Send again after verification.");
      let fresh: LiveDocumentSnapshot;
      try {
        fresh = await document.read();
      } catch {
        throw new Error(
          "Could not read the current Word document. Nothing was sent. Please try again."
        );
      }
      if (!canAccess())
        throw new Error("Access expired before sending. Send again after verification.");
      await validate(message, fresh);
      if (!canAccess()) throw new Error("The sign-in session changed. Nothing was sent.");
      return [];
    },
    [document, validate, canAccess]
  );

  return {
    document,
    snapshot,
    blocked,
    beforeSend,
    selectionChip: chip,
    removeSelectionChip: remove,
  };
};

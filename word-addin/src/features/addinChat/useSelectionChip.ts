import { useCallback, useEffect, useRef, useState } from "react";
import type { ComposerChip } from "@/components/chatPanel/chatPanelTypes";
import type { WordSelection } from "@/lib/docx/docxTypes";
import {
  anchorSelection,
  type PinnedSelection,
  pinSelection,
  type SelectionAnchor,
} from "@/lib/liveDocument/selection";
import type { LiveDocumentSnapshot } from "@/lib/liveDocument/snapshot";
import { readActiveWordSelectionAnchor, watchWordSelection } from "@/word/WordDocx";

//* Puts what the user selects in Word into the composer as a chip, without being asked.
// One chip at a time: a new selection replaces it, a bare cursor removes it. Once removed or
// sent, the same selection doesn't come back; selecting something else does. The anchor of
// each chip is kept in `selections`, by paragraph id, where the edit tool looks up an
// operation's `selection`.

// Long enough to skip the events Word fires while a selection is being dragged out.
const SETTLE_MS = 300;
// What the chip shows of the text, and what the model is sent of it.
const LABEL_CHARS = 40;
const SENT_CHARS = 4000;

const clip = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length - 1)}…` : text;

const keyOf = (selection: WordSelection) =>
  `${selection.first}:${selection.last}:${selection.text}`;

// The chip's tag names its selection by id; the connection sends that selection's anchor as
// the request's `selection`. One that couldn't be pinned carries its reason instead.
const chipAttributes = (id: string, anchor: PinnedSelection): Record<string, string> =>
  anchor.kind === "unmatched"
    ? { kind: "selection", id, status: "unmatched", reason: anchor.reason }
    : { kind: "selection", id };

const chipFor = (
  id: string,
  selection: WordSelection,
  anchor: SelectionAnchor,
  snapshot: LiveDocumentSnapshot
): ComposerChip => {
  const nameOf = (index: number) => snapshot.paragraphs[index]?.ref ?? `¶${index}`;
  const quoted = `“${clip(selection.text.replace(/\s+/g, " "), LABEL_CHARS)}”`;
  const base = {
    id,
    attributes: chipAttributes(id, pinSelection(anchor, snapshot)),
    text: clip(selection.text, SENT_CHARS),
  };
  if (anchor.kind === "text")
    return { ...base, label: `${nameOf(anchor.paragraph)} · ${quoted}`, detail: selection.text };
  if (anchor.kind === "paragraphs") {
    const span =
      anchor.first === anchor.last
        ? nameOf(anchor.first)
        : `${nameOf(anchor.first)}–${nameOf(anchor.last)}`;
    return {
      ...base,
      label: `${span} (whole paragraphs)`,
      detail:
        "Selected text can't be pinned to a spot in the paragraph (too long, repeated, or more " +
        "than one paragraph), so edits apply to whole paragraphs.",
    };
  }
  return {
    ...base,
    label: `Selection ${quoted}`,
    detail: `Not matched to the document: ${anchor.reason}`,
    tone: "warning",
  };
};

export const useSelectionChip = (
  snapshot: LiveDocumentSnapshot,
  selections: Map<string, PinnedSelection>,
  /** Off: nothing is watched and there is never a chip. */
  enabled = true
) => {
  const [chip, setChip] = useState<ComposerChip | null>(null);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  // The selection the user removed or sent, so it isn't put back.
  const done = useRef<string | null>(null);
  const shown = useRef<string | null>(null);
  // The snapshot the shown chip was pinned against; a new one pins it again.
  const shownFor = useRef<LiveDocumentSnapshot | null>(null);
  const count = useRef(0);
  const latest = useRef(0);

  const capture = useCallback(async () => {
    const call = ++latest.current;
    try {
      const selection = await readActiveWordSelectionAnchor();
      if (call !== latest.current) return;
      const key = keyOf(selection);
      if (!selection.text.trim()) {
        done.current = null;
        shown.current = null;
        setChip(null);
        return;
      }
      if (key === done.current) return;
      if (key === shown.current && shownFor.current === snapshotRef.current) return;
      done.current = null;
      shown.current = key;
      shownFor.current = snapshotRef.current;
      const id = `s${++count.current}`;
      const anchor = anchorSelection(snapshotRef.current, selection);
      selections.set(id, pinSelection(anchor, snapshotRef.current));
      setChip(chipFor(id, selection, anchor, snapshotRef.current));
    } catch {
      // Outside the body (a header, a comment): nothing to attach.
      if (call !== latest.current) return;
      shown.current = null;
      setChip(null);
    }
  }, [selections]);

  useEffect(() => {
    if (!enabled) {
      shown.current = null;
      setChip(null);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = watchWordSelection(() => {
      clearTimeout(timer);
      timer = setTimeout(() => void capture(), SETTLE_MS);
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [capture, enabled]);

  // Once the document has been read (and after each re-read), pin what is selected now
  // against it. A dismissed selection stays dismissed.
  useEffect(() => {
    if (enabled && snapshot.paragraphs.length) void capture();
  }, [snapshot, capture, enabled]);

  const remove = useCallback(() => {
    done.current = shown.current;
    shown.current = null;
    setChip(null);
  }, []);

  return { chip, remove };
};

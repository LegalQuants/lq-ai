import { splitChips } from "@/lib/chat/composerChips";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ComposerChip, ChatMessage } from "@/components/chatPanel/chatPanelTypes";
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
// sent, the same selection doesn't come back; selecting something else does. Only the last submitted
// anchor stays in `selections` for regeneration. Pending proposals keep their own targets.

// Long enough to skip the events Word fires while a selection is being dragged out.
const SETTLE_MS = 300;
// What the chip shows of the text, and what the model is sent of it.
const LABEL_CHARS = 40;
const SENT_CHARS = 4000;

const clip = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length - 1)}…` : text;

const keyOf = (selection: WordSelection) =>
  JSON.stringify([
    selection.first,
    selection.last,
    selection.firstInTable,
    selection.lastInTable,
    selection.text,
    selection.occurrence,
  ]);

const spanOf = (snapshot: LiveDocumentSnapshot, selection: WordSelection) =>
  JSON.stringify(
    snapshot.paragraphs.slice(selection.first, selection.last + 1).map((p) => [p.id, p.cell])
  );

const selectionId = (message: ChatMessage) => {
  const chips = message.parts
    .flatMap((part) => (part.type === "text" ? splitChips(part.content).chips : []))
    .filter((chip) => chip.attributes.kind === "selection");
  if (chips.length > 1 || (chips.length && !chips[0].attributes.id))
    throw new Error("Select one target in Word.");
  return chips[0]?.attributes.id;
};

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
  if (anchor.kind === "paragraphs" && anchor.first === anchor.last)
    return {
      ...base,
      label: "Unclear selection " + quoted,
      tone: "warning",
      detail: "Reselect a shorter, unique passage.",
    };
  if (anchor.kind === "paragraphs") {
    const span = nameOf(anchor.first) + "–" + nameOf(anchor.last);
    return {
      ...base,
      label: `${span} (whole paragraphs)`,
      detail: "This selection covers multiple paragraphs. Edits target whole paragraphs.",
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
  canAccess: () => boolean,
  /** Off: nothing is watched and there is never a chip. */
  enabled: boolean | "changes-only" = true
) => {
  const [chip, setChip] = useState<ComposerChip | null>(null);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  // The selection the user removed or sent, so it isn't put back.
  const done = useRef<string | null>(null);
  // Silently baseline the first successful read after an account switch.
  // Focus changes can fire selection events for the very same highlight.
  const baseline = useRef(enabled === "changes-only");
  type Capture = { id: string; key: string; span: string; pinned: PinnedSelection };
  const shown = useRef<Capture | null>(null);
  const sent = useRef<Capture | null>(null);
  const count = useRef(0);
  const latest = useRef(0);

  const forgetShown = useCallback(() => {
    shown.current = null;
    setChip(null);
  }, []);

  const cancelCapture = useCallback(() => {
    latest.current++;
  }, []);

  const capture = useCallback(async () => {
    if (!canAccess()) return;
    const call = ++latest.current;
    try {
      const selection = await readActiveWordSelectionAnchor(canAccess);
      if (call !== latest.current || !canAccess()) return;
      const key = keyOf(selection);
      if (baseline.current) {
        baseline.current = false;
        done.current = key;
      }
      if (!selection.text.trim()) {
        done.current = null;
        forgetShown();
        return;
      }
      const current = snapshotRef.current;
      const span = spanOf(current, selection);
      if (key === done.current || (key === shown.current?.key && shown.current.span === span))
        return;
      forgetShown();
      done.current = null;
      const id = "s" + ++count.current;
      const anchor = anchorSelection(current, selection);
      shown.current = { id, key, span, pinned: pinSelection(anchor, current) };
      setChip(chipFor(id, selection, anchor, current));
    } catch {
      if (call === latest.current) forgetShown();
    }
  }, [canAccess, forgetShown]);

  // A fresh send-time read must not replace or remove the chip the user approved.
  // Repin only on an actual Word selection event, or the first successful read.
  const ready = enabled && snapshot.paragraphs.length > 0;
  useEffect(() => {
    if (!ready || !canAccess()) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = true;
    const stop = watchWordSelection(() => {
      if (!active || !canAccess()) return;
      clearTimeout(timer);
      timer = setTimeout(() => void capture(), SETTLE_MS);
    });
    void capture();
    return () => {
      active = false;
      cancelCapture();
      clearTimeout(timer);
      stop();
    };
  }, [capture, cancelCapture, ready, canAccess]);

  const remove = useCallback(() => {
    cancelCapture();
    if (shown.current) done.current = shown.current.key;
    forgetShown();
  }, [cancelCapture, forgetShown]);

  const validate = useCallback(
    async (message: ChatMessage, fresh: LiveDocumentSnapshot) => {
      const id = selectionId(message);
      if (!id) return;
      if (!canAccess()) throw new Error("The sign-in session changed.");
      const target = shown.current?.id === id ? shown.current : sent.current;
      const pinned = target?.pinned;
      const selection = await readActiveWordSelectionAnchor(canAccess).catch(() => null);
      if (
        target?.id !== id ||
        !selection ||
        target.key !== keyOf(selection) ||
        target.span !== spanOf(fresh, selection) ||
        !pinned ||
        pinned.kind === "unmatched" ||
        (pinned.kind === "paragraphs" && selection.first === selection.last) ||
        JSON.stringify(pinSelection(anchorSelection(fresh, selection), fresh)) !==
          JSON.stringify(pinned)
      ) {
        throw new Error(
          "The selection could not be verified. Reselect the text in Word or remove the selection before sending."
        );
      }
    },
    [canAccess]
  );

  // A pending proposal has its own copy. Only the last sent target can be regenerated.
  const retain = useCallback(
    (message: ChatMessage) => {
      const id = selectionId(message);
      if (id && shown.current?.id !== id)
        throw new Error("The selection changed. Reselect the text in Word.");
      selections.clear();
      sent.current = id ? shown.current : null;
      if (sent.current) selections.set(sent.current.id, sent.current.pinned);
    },
    [selections]
  );

  const clear = useCallback(() => {
    remove();
    sent.current = null;
    selections.clear();
  }, [remove, selections]);

  return { chip, remove, validate, retain, clear };
};

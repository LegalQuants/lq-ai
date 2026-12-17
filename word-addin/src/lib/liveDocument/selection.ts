import { occurrencesOf } from "../docx/docxDocumentEdits";
import type { WordSelection } from "../docx/docxTypes";
import { type DocumentOperationInput, withParagraphTarget } from "./operations";
import type { LiveDocumentSnapshot } from "./snapshot";

//* The user's Word selection pinned to the snapshot: the paragraph and match of the
// selected text, or the paragraphs selected, or why it can't be used. A pinned selection
// names paragraphs by id, so it travels with the request and an operation can name it.

/** A selection pinned to the document as read, or why it couldn't be. */
export type SelectionAnchor =
  | { kind: "text"; paragraph: number; find: string; occurrence: number }
  | { kind: "paragraphs"; first: number; last: number }
  | { kind: "unmatched"; reason: string };

const cellKey = (paragraph: LiveDocumentSnapshot["paragraphs"][number]) =>
  paragraph.cell ? `${paragraph.cell.table}:${paragraph.cell.row}:${paragraph.cell.cell}` : "";

/**
 * Pins Word's selection to the snapshot. Word numbers paragraphs the way the snapshot does,
 * table cells included, so the indexes should agree; whether each end is in a table, and the
 * selected text, are checked so that a disagreement is reported rather than edited.
 */
export const anchorSelection = (
  snapshot: LiveDocumentSnapshot,
  selection: WordSelection
): SelectionAnchor => {
  const { first, last, text } = selection;
  const firstParagraph = snapshot.paragraphs[first];
  const lastParagraph = snapshot.paragraphs[last];
  if (!firstParagraph || !lastParagraph)
    return {
      kind: "unmatched",
      reason: `Word puts the selection in paragraph ${last}, which the document as read doesn't have. Read it again.`,
    };
  if (
    !!firstParagraph.cell !== selection.firstInTable ||
    !!lastParagraph.cell !== selection.lastInTable
  )
    return {
      kind: "unmatched",
      reason: `Word and the document as read disagree about whether paragraph ${first} is in a table. Read it again.`,
    };
  if (first !== last) {
    const key = cellKey(firstParagraph);
    const span = snapshot.paragraphs.slice(first, last + 1);
    if (span.some((paragraph) => cellKey(paragraph) !== key))
      return {
        kind: "unmatched",
        reason:
          "The selection crosses the edge of a table cell. Select within one cell, or outside the table.",
      };
    return { kind: "paragraphs", first, last };
  }
  if (!text) return { kind: "paragraphs", first, last };
  const found = occurrencesOf(firstParagraph.text, text).length;
  // Word couldn't search (the text is too long), so a single match is the only safe one.
  const occurrence = selection.occurrence ?? (found === 1 ? 1 : undefined);
  if (found === 0 || (occurrence !== undefined && found < occurrence))
    return {
      kind: "unmatched",
      reason:
        `The selected text isn't in paragraph ${first} as read. A field or a tracked change can ` +
        "make Word's text differ; read the document again, or select less.",
    };
  if (occurrence === undefined) return { kind: "paragraphs", first, last };
  return { kind: "text", paragraph: first, find: text, occurrence };
};

/**
 * A selection anchor with its paragraphs named by id, so it still names the same paragraphs
 * after the document has been read again with paragraphs added above them.
 */
export type PinnedSelection =
  | { kind: "text"; paragraph: string; find: string; occurrence: number }
  | { kind: "paragraphs"; first: string; last: string }
  | { kind: "unmatched"; reason: string };

/** The anchor, found in `snapshot`, by paragraph id. */
export const pinSelection = (
  anchor: SelectionAnchor,
  snapshot: LiveDocumentSnapshot
): PinnedSelection => {
  const idAt = (index: number) => snapshot.paragraphs[index].id;
  if (anchor.kind === "text") return { ...anchor, paragraph: idAt(anchor.paragraph) };
  if (anchor.kind === "paragraphs")
    return { kind: "paragraphs", first: idAt(anchor.first), last: idAt(anchor.last) };
  return anchor;
};

/**
 * The operation with its `selection` turned into a paragraph (and, for replace, the find and
 * occurrence), from the selections the user attached.
 */
export const resolveOperationSelection = (
  input: DocumentOperationInput,
  selections: ReadonlyMap<string, PinnedSelection>
): DocumentOperationInput => {
  if (input.selection === undefined) return input;
  const anchor = selections.get(input.selection);
  if (!anchor || anchor.kind === "unmatched")
    throw new Error(
      `Selection "${input.selection}" can't be used; name the paragraph and text instead.`
    );
  if (anchor.kind === "paragraphs") {
    if (input.kind === "replace" || anchor.first !== anchor.last)
      throw new Error(
        `Selection "${input.selection}" covers paragraphs ${anchor.first} to ${anchor.last}; ` +
          "make one operation per paragraph, by id."
      );
    return withParagraphTarget(input, anchor.first);
  }
  const targeted = withParagraphTarget(input, anchor.paragraph);
  if (input.kind !== "replace") return targeted;
  if (
    (input.find !== undefined && input.find !== anchor.find) ||
    (input.occurrence !== undefined && input.occurrence !== anchor.occurrence)
  )
    throw new Error("The text or occurrence conflicts with the selection.");
  return { ...targeted, find: anchor.find, occurrence: anchor.occurrence };
};

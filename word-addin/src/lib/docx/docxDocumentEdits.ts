import { documentToBlocksFXP, documentToJsonFXP } from "./DocxToJson";
import { extractDocxComments } from "./docxComments";
import type { DocxXmlParts, JxmlComment, JxmlParagraph, ParseOptions } from "./docxTypes";
import {
  applyParagraphEdits,
  deleteParagraphXml,
  diffTextEdits,
  insertParagraphXml,
  spliceParagraphs,
  type TextEdit,
  type TrackedRevision,
} from "./docxTrackedEdits";

//* Edits to a whole document.xml, addressed by paragraph index, for a caller (a chat tool,
// a review panel) that sees the document as a list of paragraphs. Every index refers to the
// document as it was read, before any of the operations. Each paragraph is edited through
// docxTrackedEdits.ts and spliced back by position.

export type DocumentOperation =
  /** Replace `find` (literal) in one paragraph; `occurrence` is 1-based, omitted means every one. */
  | { kind: "replace"; paragraph: number; find: string; replace: string; occurrence?: number }
  /** Give a paragraph new text; only the words that differ are changed. */
  | { kind: "rewrite"; paragraph: number; text: string }
  /** New paragraphs after paragraph `after` (-1 puts them first), one per line of `text`. */
  | { kind: "insertParagraph"; after: number; text: string }
  | { kind: "deleteParagraph"; paragraph: number };

// The projection both the reader of the document and the editor use, so the paragraph
// indexes and the placeholders in the text are the same on both sides.
export const DOCUMENT_EDIT_OPTIONS: ParseOptions = {
  includeRawXml: true,
  includeImages: true,
  includeMathML: true,
  includeRunFormatting: false,
};

/** Where a paragraph sits in a table, counted from 0. A nested table gives its own cell. */
export type TableCellPosition = {
  /** Tables in document order, nested ones included. */
  table: number;
  row: number;
  cell: number;
  /** 1 for a table in the body, 2 for a table inside a cell, and so on. */
  depth: number;
  /** The cell's last paragraph holds the end-of-cell mark, which can't be deleted. */
  lastInCell: boolean;
};

/** A paragraph as the editor reads it: `cell` is set when it is inside a table. */
export type DocumentParagraph = JxmlParagraph & { cell?: TableCellPosition };

// Matches the opening and closing tags of tables, rows and cells, but not their property
// elements (w:tblPr, w:trPr, w:tcPr), which share the prefix.
const TABLE_TAG = /<(\/?)w:(tbl|tr|tc)(?=[\s/>])[^>]*?(\/?)>/g;

/**
 * The table cell each paragraph is in, found from the paragraphs' source positions in
 * `documentXml` (read them with includeRawXml). The paragraphs list includes table
 * paragraphs in document order, the same as Word's `body.paragraphs`, so this is what
 * tells them apart.
 */
export const tableCellPositions = (
  documentXml: string,
  paragraphs: JxmlParagraph[]
): (TableCellPosition | undefined)[] => {
  const tags = [...documentXml.matchAll(TABLE_TAG)];
  const stack: { table: number; row: number; cell: number }[] = [];
  let tables = 0;
  let tag = 0;
  const positions = paragraphs.map((paragraph) => {
    const start = paragraph.source?.start;
    if (start === undefined) return undefined;
    for (; tag < tags.length && (tags[tag].index ?? 0) < start; tag++) {
      const [, closing, name, selfClosing] = tags[tag];
      const top = stack.at(-1);
      if (closing) {
        if (name === "tbl") stack.pop();
      } else if (selfClosing) {
        // An empty <w:tc/> still takes a cell's place in its row.
        if (name === "tc" && top) top.cell++;
      } else if (name === "tbl") stack.push({ table: tables++, row: -1, cell: -1 });
      else if (name === "tr" && top) {
        top.row++;
        top.cell = -1;
      } else if (name === "tc" && top) top.cell++;
    }
    const top = stack.at(-1);
    return top ? { ...top, depth: stack.length, lastInCell: false } : undefined;
  });
  // The last paragraph seen for each cell is the one holding its end-of-cell mark.
  const lastOfCell = new Map<string, TableCellPosition>();
  for (const position of positions)
    if (position) lastOfCell.set(`${position.table}:${position.row}:${position.cell}`, position);
  for (const position of lastOfCell.values()) position.lastInCell = true;
  return positions;
};

/** Pass numbering.xml and styles.xml as well to get list labels (`formatting.numbering`). */
export const readDocumentParagraphs = (
  documentXml: string,
  numberingXml?: string,
  stylesXml?: string
): DocumentParagraph[] => {
  const paragraphs = documentToJsonFXP(documentXml, numberingXml, stylesXml, DOCUMENT_EDIT_OPTIONS);
  return withCells(documentXml, paragraphs);
};

const withCells = (documentXml: string, paragraphs: JxmlParagraph[]): DocumentParagraph[] => {
  const cells = tableCellPositions(documentXml, paragraphs);
  return paragraphs.map((paragraph, index) => {
    const cell = cells[index];
    return cell ? { ...paragraph, cell } : paragraph;
  });
};

export type CommentedDocument = {
  paragraphs: DocumentParagraph[];
  comments: JxmlComment[];
  /** What couldn't be matched up (a comment with no body, or no place in the text). */
  warnings: string[];
};

/**
 * The paragraphs as `readDocumentParagraphs` reads them, plus the comments on them. Pass
 * comments.xml and commentsExtended.xml (replies and resolved state) in `parts`.
 */
export const readDocumentWithComments = (parts: DocxXmlParts): CommentedDocument => {
  const { documentXml, numberingXml, stylesXml } = parts;
  // Comment markers add no characters, so the text and indexes are the ones editDocumentXml
  // reads. With comments on, though, a paragraph the parser can't read throws rather than
  // falling back to its bare text; the document is then read without its comments.
  try {
    const paragraphs = documentToJsonFXP(documentXml, numberingXml, stylesXml, {
      ...DOCUMENT_EDIT_OPTIONS,
      includeComments: true,
    });
    const { comments, warnings } = extractDocxComments(parts, paragraphs, (xml) =>
      documentToBlocksFXP(xml, numberingXml, stylesXml)
    );
    return { paragraphs: withCells(documentXml, paragraphs), comments, warnings };
  } catch (error) {
    return {
      paragraphs: readDocumentParagraphs(documentXml, numberingXml, stylesXml),
      comments: [],
      warnings: [
        `The comments could not be read: ${error instanceof Error ? error.message : String(error)}`,
      ],
    };
  }
};

/** Where `find` starts in `text`, without overlaps; what a replace's `occurrence` counts. */
export const occurrencesOf = (text: string, find: string) => {
  const starts: number[] = [];
  for (let at = text.indexOf(find); at !== -1 && find; at = text.indexOf(find, at + find.length))
    starts.push(at);
  return starts;
};

type Replacement = Extract<DocumentOperation, { kind: "replace" }>;

const replacementStarts = (text: string, operation: Replacement): number[] => {
  const starts = occurrencesOf(text, operation.find);
  if (!starts.length)
    throw new Error(`"${operation.find}" is not in paragraph ${operation.paragraph}.`);
  const chosen = operation.occurrence === undefined ? starts : [starts[operation.occurrence - 1]];
  if (chosen[0] === undefined)
    throw new Error(
      `Paragraph ${operation.paragraph} has ${starts.length} of "${operation.find}", not ${operation.occurrence}.`
    );
  return chosen;
};

/** The edits a replace or rewrite makes to a paragraph's text, or an error the caller can show. */
const textEditsFor = (
  text: string,
  operation: Extract<DocumentOperation, { kind: "replace" | "rewrite" }>
): TextEdit[] => {
  if (operation.kind === "rewrite") return diffTextEdits(text, operation.text);
  return replacementStarts(text, operation).flatMap((start) =>
    diffTextEdits(operation.find, operation.replace).map((edit) => ({
      start: start + edit.start,
      end: start + edit.end,
      insert: edit.insert,
    }))
  );
};

/**
 * Apply the operations and return the new document.xml. `expectedTexts` is the text of each
 * paragraph as the caller saw it; if the document no longer matches, nothing is changed and
 * this throws, so an edit is never made against text the caller hasn't seen.
 */
export const editDocumentXml = (
  documentXml: string,
  operations: DocumentOperation[],
  revision: TrackedRevision | null,
  expectedTexts?: string[]
): string => {
  // Word can discard a comment when the reviewer accepts a tracked deletion.
  // Check the live XML, even when Office omits the separate comments part.
  const marked = documentXml.match(/<(?:[\w.-]+:)?comment(?:RangeStart|RangeEnd|Reference)\b/g);
  const annotated = marked ? readDocumentWithComments({ documentXml }) : undefined;
  const paragraphs = annotated?.paragraphs ?? readDocumentParagraphs(documentXml);
  if (expectedTexts && expectedTexts.length !== paragraphs.length)
    throw new Error(
      `The document has ${paragraphs.length} paragraphs, not the ${expectedTexts.length} that were read. Read it again.`
    );
  const paragraphAt = (index: number) => {
    const paragraph = paragraphs[index];
    if (!paragraph) throw new Error(`There is no paragraph ${index}.`);
    if (expectedTexts && expectedTexts[index] !== paragraph.text)
      throw new Error(`Paragraph ${index} has changed since it was read. Read the document again.`);
    return paragraph;
  };

  const edits = new Map<number, TextEdit[]>();
  const deleted = new Set<number>();
  const inserted = new Map<number, string[]>();
  for (const operation of operations) {
    if (operation.kind === "insertParagraph") {
      if (!paragraphs.length) throw new Error("The document has no paragraph to insert beside.");
      if (operation.after !== -1) paragraphAt(operation.after);
      const lines = operation.text.split(/\r?\n/);
      inserted.set(operation.after, [...(inserted.get(operation.after) ?? []), ...lines]);
      continue;
    }
    const paragraph = paragraphAt(operation.paragraph);
    if (operation.kind === "deleteParagraph") {
      deleted.add(operation.paragraph);
      continue;
    }
    const found = textEditsFor(paragraph.text, operation);
    edits.set(operation.paragraph, [...(edits.get(operation.paragraph) ?? []), ...found]);
  }
  for (const index of deleted)
    if (edits.has(index))
      throw new Error(`Paragraph ${index} is both edited and deleted; do one or the other.`);

  if (annotated && (deleted.size || edits.size)) {
    const positions = new Map(paragraphs.map((p, index) => [p.id ?? `p:${index}`, index]));
    const unknown = "Could not verify the comment anchors. Use Word to review this change.";
    const parsed = paragraphs.reduce((n, p) => n + (p.commentMarkers?.length ?? 0), 0);
    if (parsed !== marked?.length || !annotated.comments.length) throw new Error(unknown);
    for (const { anchor } of annotated.comments) {
      if (!anchor) throw new Error(unknown);
      const first = positions.get(anchor.start.paragraphId);
      const last = positions.get(anchor.end.paragraphId);
      if (first === undefined || last === undefined) throw new Error(unknown);
      for (let i = first; i <= last; i++) {
        const from = i === first ? anchor.start.offset : 0;
        const to = i === last ? anchor.end.offset : paragraphs[i].text.length;
        const overlaps = edits
          .get(i)
          ?.some(
            ({ start, end }) =>
              end > start && (from === to ? start <= from && end >= to : start < to && end > from)
          );
        if (deleted.has(i) || overlaps)
          throw new Error(
            "Accepting this change could remove a comment. Use Word to review the commented text."
          );
      }
    }
  }

  const touched = new Set(
    [...edits.keys(), ...deleted, ...inserted.keys()].map((i) => Math.max(i, 0))
  );
  const patches = [...touched].map((index) => {
    const paragraph = paragraphs[index];
    // A cell's last paragraph keeps its mark: deleting it would merge across the end of the
    // cell, so only its text goes and the cell is left with an empty paragraph.
    const own = deleted.has(index)
      ? deleteParagraphXml(paragraph, revision, { keepMark: !!paragraph.cell?.lastInCell })
      : edits.has(index)
        ? applyParagraphEdits(paragraph, edits.get(index) ?? [], revision)
        : paragraph.xml;
    const newParagraphs = (after: number) =>
      (inserted.get(after) ?? [])
        .map((text) => insertParagraphXml(text, paragraph, revision))
        .join("");
    return { paragraph, xml: (index === 0 ? newParagraphs(-1) : "") + own + newParagraphs(index) };
  });
  return spliceParagraphs(documentXml, patches);
};

/* #region References */

// A label without its closing dot: "6." is "6", "(i)" stays "(i)".
const labelPart = (label: string) => label.trim().replace(/\.+$/, "");

/**
 * The full reference of each list paragraph, built from the labels of the levels above it
 * in the same list: "§6.", "a." and "(i)" give "§6.a.(i)". A label that already repeats
 * its parent ("6.1." under "6.") replaces the path rather than extending it. Paragraphs
 * that aren't in a list get undefined.
 */
export const paragraphReferences = (paragraphs: JxmlParagraph[]): (string | undefined)[] => {
  const lists = new Map<number, string[]>();
  return paragraphs.map(({ formatting }) => {
    const { numbering, numberingId, numberingLevel } = formatting;
    if (!numbering || numberingId === undefined || numberingLevel === undefined) return;
    const levels = (lists.get(numberingId) ?? []).slice(0, numberingLevel);
    levels[numberingLevel] = labelPart(numbering);
    lists.set(numberingId, levels);
    return levels.reduce<string>((path, part) => {
      if (!part) return path;
      if (!path) return part;
      return part.startsWith(path) ? part : `${path}.${part}`;
    }, "");
  });
};

// How a reference is compared: "§ 6.a.(i)", "6.A.(i)." and "section 6.a.(i)" are the same.
const normalizeReference = (reference: string) =>
  reference
    .toLowerCase()
    .replace(/^(§|¶|section|sec\.|paragraph|para\.)/, "")
    .replace(/[\s§¶]/g, "")
    .replace(/\.+$/, "");

/** The index of the one paragraph whose reference matches, or an error that says why not. */
/** `nameOf` says how the error names the paragraphs that match: by index unless told otherwise. */
export const resolveReference = (
  references: (string | undefined)[],
  reference: string,
  nameOf: (index: number) => string = String
): number => {
  const wanted = normalizeReference(reference);
  const matches = references.flatMap((candidate, index) =>
    candidate !== undefined && wanted && normalizeReference(candidate) === wanted ? [index] : []
  );
  if (matches.length === 1) return matches[0];
  if (matches.length)
    throw new Error(
      `"${reference}" matches paragraphs ${matches.map(nameOf).join(", ")}; name one of them instead.`
    );
  throw new Error(`No paragraph is numbered "${reference}".`);
};

/* #endregion */

/* #region Preview */

export type DiffSegment = { kind: "same" | "delete" | "insert"; text: string };

/** What one operation would do, for showing before it is applied. */
export type OperationPreview =
  | { kind: "edit" | "insert" | "delete"; segments: DiffSegment[] }
  | { kind: "error"; message: string };

// Unchanged text longer than this is cut down to its ends, so a one-word change in a long
// paragraph stays a short line in a narrow pane.
const CONTEXT = 40;

const elide = (text: string, keepStart: boolean, keepEnd: boolean) => {
  if (text.length <= CONTEXT * 2) return text;
  const head = keepStart ? text.slice(0, CONTEXT) : "";
  const tail = keepEnd ? text.slice(-CONTEXT) : "";
  return `${head}…${tail}`;
};

/** The paragraph's text with the edits shown as deleted and inserted segments. */
export const diffSegments = (text: string, edits: TextEdit[]): DiffSegment[] => {
  const segments: DiffSegment[] = [];
  let at = 0;
  for (const edit of [...edits].sort((a, b) => a.start - b.start)) {
    if (edit.start > at) segments.push({ kind: "same", text: text.slice(at, edit.start) });
    if (edit.end > edit.start)
      segments.push({ kind: "delete", text: text.slice(edit.start, edit.end) });
    if (edit.insert) segments.push({ kind: "insert", text: edit.insert });
    at = Math.max(at, edit.end);
  }
  if (at < text.length) segments.push({ kind: "same", text: text.slice(at) });
  return segments.map((segment, index) =>
    segment.kind === "same"
      ? { kind: "same", text: elide(segment.text, index > 0, index < segments.length - 1) }
      : segment
  );
};

/**
 * What an operation would do to paragraphs with these texts, worked out by the same code
 * that makes the edit, so a preview that shows an error is an edit that would fail.
 */
export const previewDocumentOperation = (
  texts: string[],
  operation: DocumentOperation
): OperationPreview => {
  try {
    if (operation.kind === "insertParagraph") {
      if (operation.after !== -1 && texts[operation.after] === undefined)
        throw new Error(`There is no paragraph ${operation.after}.`);
      return { kind: "insert", segments: [{ kind: "insert", text: operation.text }] };
    }
    const text = texts[operation.paragraph];
    if (text === undefined) throw new Error(`There is no paragraph ${operation.paragraph}.`);
    if (operation.kind === "deleteParagraph")
      return { kind: "delete", segments: [{ kind: "delete", text }] };
    return { kind: "edit", segments: diffSegments(text, textEditsFor(text, operation)) };
  } catch (error) {
    return { kind: "error", message: error instanceof Error ? error.message : String(error) };
  }
};

/* #endregion */

/* #region Applying a proposal in parts */

const applyTextEdits = (text: string, edits: TextEdit[]) => {
  let result = "";
  let at = 0;
  for (const edit of [...edits].sort((a, b) => a.start - b.start)) {
    result += text.slice(at, Math.max(at, edit.start)) + edit.insert;
    at = Math.max(at, edit.end);
  }
  return result + text.slice(at);
};

/**
 * The paragraph texts once `operations` are made against paragraphs with these texts, as the
 * document reads back after editDocumentXml: an edited paragraph reads as its new text, a
 * deleted one as empty (the tracked deletion keeps it until it is accepted), and inserted
 * paragraphs follow the one they were inserted after.
 */
export const textsAfterEdits = (texts: string[], operations: DocumentOperation[]): string[] => {
  const edits = new Map<number, TextEdit[]>();
  const deleted = new Set<number>();
  const inserted = new Map<number, string[]>();
  for (const operation of operations) {
    if (operation.kind === "insertParagraph") {
      const lines = operation.text.split(/\r?\n/);
      inserted.set(operation.after, [...(inserted.get(operation.after) ?? []), ...lines]);
    } else if (operation.kind === "deleteParagraph") deleted.add(operation.paragraph);
    else {
      const text = texts[operation.paragraph];
      if (text === undefined) throw new Error(`There is no paragraph ${operation.paragraph}.`);
      edits.set(operation.paragraph, [
        ...(edits.get(operation.paragraph) ?? []),
        ...textEditsFor(text, operation),
      ]);
    }
  }
  return [
    ...(inserted.get(-1) ?? []),
    ...texts.flatMap((text, index) => [
      deleted.has(index) ? "" : applyTextEdits(text, edits.get(index) ?? []),
      ...(inserted.get(index) ?? []),
    ]),
  ];
};

/**
 * An operation addressed to the document before `applied` were made, readdressed to the
 * document after them. Only insertions move paragraphs: each one above a paragraph pushes it
 * down. New paragraphs go after any that earlier operations inserted at the same place.
 */
const targetAfterApprovals = (
  operation: DocumentOperation,
  applied: DocumentOperation[]
): DocumentOperation => {
  // Both separate approvals and the ordered writer pass only successful rows,
  // still addressed to the same snapshot. A whole paragraph preview cannot
  // authorize removing a change made since that snapshot.
  if (
    (operation.kind === "rewrite" || operation.kind === "deleteParagraph") &&
    applied.some(
      (item) => item.kind !== "insertParagraph" && item.paragraph === operation.paragraph
    )
  ) {
    throw new Error("This paragraph was already changed. Request a new proposal to review it.");
  }
  const linesAt = (after: number) =>
    applied.reduce(
      (count, item) =>
        item.kind === "insertParagraph" && item.after === after
          ? count + item.text.split(/\r?\n/).length
          : count,
      0
    );
  const shift = (index: number) =>
    index +
    applied.reduce(
      (count, item) =>
        item.kind === "insertParagraph" && item.after < index
          ? count + item.text.split(/\r?\n/).length
          : count,
      0
    );
  if (operation.kind === "insertParagraph")
    return {
      ...operation,
      after:
        operation.after === -1
          ? linesAt(-1) - 1
          : shift(operation.after) + linesAt(operation.after),
    };
  return { ...operation, paragraph: shift(operation.paragraph) };
};

export type InOrderEditResult = {
  documentXml: string;
  /** Positions in `operations` that were made, in order. */
  applied: number[];
  /** Positions that couldn't be made, with why; the rest went ahead without them. */
  failed: { position: number; reason: string }[];
  /** The paragraph texts afterwards, as the document will read back. */
  texts: string[];
};

// Each earlier batch uses the coordinates immediately before that batch was applied.
const moveSpan = (start: number, length: number, batches: TextEdit[][]): number | undefined => {
  for (const edits of batches) {
    const end = start + length;
    let shift = 0;
    for (const edit of edits) {
      if (edit.end <= start) shift += edit.insert.length - (edit.end - edit.start);
      else if (edit.start < end) return undefined;
    }
    start += shift;
  }
  return start;
};

const resolveReplacements = (
  original: string,
  current: string,
  operation: Replacement,
  batches: TextEdit[][]
): Replacement[] => {
  if (!batches.length) return [operation];
  const originalTargets = replacementStarts(original, operation);

  const currentStarts = occurrencesOf(current, operation.find);
  const ranks = new Map(currentStarts.map((start, i) => [start, i + 1]));
  const resolved: Replacement[] = [];
  for (const start of originalTargets) {
    const mapped = moveSpan(start, operation.find.length, batches);
    if (mapped === undefined) {
      if (operation.occurrence === undefined) continue;
      throw new Error(`Occurrence ${operation.occurrence} of "${operation.find}" has changed.`);
    }
    const occurrence = ranks.get(mapped);
    if (occurrence === undefined)
      throw new Error(`The original match for "${operation.find}" can no longer be identified.`);
    resolved.push({ ...operation, occurrence });
  }
  if (!resolved.length)
    throw new Error(`"${operation.find}" is not in paragraph ${operation.paragraph}.`);
  // Keep the single replace-all path when all live matches were approved.
  if (operation.occurrence === undefined && resolved.length === currentStarts.length)
    return [operation];
  return resolved;
};

const runInOrder = (
  before: string[],
  operations: DocumentOperation[],
  write?: (rows: DocumentOperation[], current: string[]) => void
) => {
  let current = before;
  const done: DocumentOperation[] = [];
  const batches = new Map<number, TextEdit[][]>();
  const applied: number[] = [];
  const failed: InOrderEditResult["failed"] = [];

  operations.forEach((operation, position) => {
    try {
      const rebased = targetAfterApprovals(operation, done);
      let rows = [rebased];
      if (rebased.kind === "insertParagraph") {
        if (!current.length) throw new Error("The document has no paragraph to insert beside.");
        if (rebased.after !== -1 && current[rebased.after] === undefined)
          throw new Error(`There is no paragraph ${rebased.after}.`);
      } else if (current[rebased.paragraph] === undefined) {
        throw new Error(`There is no paragraph ${rebased.paragraph}.`);
      }

      if (operation.kind === "replace" && rebased.kind === "replace")
        rows = resolveReplacements(
          before[operation.paragraph],
          current[rebased.paragraph],
          rebased,
          batches.get(operation.paragraph) ?? []
        );

      const next = textsAfterEdits(current, rows);
      const edits = rows.flatMap((row) => {
        if (row.kind === "insertParagraph") return [];
        const previous = current[row.paragraph];
        return row.kind === "deleteParagraph"
          ? [{ start: 0, end: previous.length, insert: "" }]
          : textEditsFor(previous, row);
      });
      write?.(rows, current);
      if (operation.kind !== "insertParagraph" && edits.length) {
        const prior = batches.get(operation.paragraph) ?? [];
        batches.set(operation.paragraph, [...prior, edits]);
      }
      current = next;
      done.push(operation);
      applied.push(position);
    } catch (error) {
      failed.push({ position, reason: error instanceof Error ? error.message : String(error) });
    }
  });
  return { applied, failed, texts: current, batches };
};

/**
 * Readdress a single row after other approvals. If an earlier row changed the same
 * paragraph, only the original snapshot can identify the approved matches.
 */
export const rebaseOperation = (
  operation: DocumentOperation,
  applied: DocumentOperation[],
  original?: string[]
): DocumentOperation => {
  const shifted = targetAfterApprovals(operation, applied);
  if (operation.kind !== "replace" || shifted.kind !== "replace") return shifted;
  const touched = applied.some(
    (item) => item.kind !== "insertParagraph" && item.paragraph === operation.paragraph
  );
  if (!touched) return shifted;
  if (!original) throw new Error("Recheck this replacement against the original document.");
  const { texts, batches, failed } = runInOrder(original, applied);
  if (failed.length) throw new Error(failed[0].reason);
  const rows = resolveReplacements(
    original[operation.paragraph],
    texts[shifted.paragraph],
    shifted,
    batches.get(operation.paragraph) ?? []
  );
  if (rows.length !== 1) throw new Error("Review the remaining matches before replacing them.");
  return rows[0];
};

/** Predict the text with the same targeting as the XML editor. Throws if a row fails. */
export const textsAfterEditsInOrder = (
  texts: string[],
  operations: DocumentOperation[]
): string[] => {
  const result = runInOrder(texts, operations);
  if (result.failed.length) throw new Error(result.failed[0].reason);
  return result.texts;
};

/**
 * Apply rows in order to the document the caller read. Replace targets refer to occurrences in
 * that original text, and paragraph indexes move past earlier insertions. A numbered occurrence
 * that was changed by a previous row fails, while a replace-all still edits its surviving matches.
 */
export const editDocumentXmlInOrder = (
  documentXml: string,
  operations: DocumentOperation[],
  revision: TrackedRevision | null,
  expectedTexts: string[]
): InOrderEditResult => {
  let xml = documentXml;
  const { applied, failed } = runInOrder(expectedTexts, operations, (rows, current) => {
    xml = editDocumentXml(xml, rows, revision, current);
  });
  // The prediction omits unrelated live changes. Keep it only for stale checks above.
  const texts = readDocumentParagraphs(xml).map((paragraph) => paragraph.text);
  return { documentXml: xml, applied, failed, texts };
};

/**
 * The positions in `operations` whose results could not be verified in `after`.
 * Insertions shift later paragraphs. Tracked deletions keep an empty paragraph in place.
 * If the paragraph count differs from the prediction, positions cannot be verified reliably.
 */
export const missingDocumentEdits = (
  before: string[],
  after: string[],
  operations: DocumentOperation[]
): number[] => {
  const positions = operations.map((_, position) => position);
  let expected: string[];
  try {
    expected = textsAfterEditsInOrder(before, operations);
  } catch {
    return positions;
  }
  if (after.length !== expected.length) return positions;

  const insertions = new Map<number, { position: number; length: number }[]>();
  operations.forEach((operation, position) => {
    if (operation.kind !== "insertParagraph") return;
    const group = insertions.get(operation.after) ?? [];
    group.push({ position, length: operation.text.split(/\r?\n/).length });
    insertions.set(operation.after, group);
  });

  const matchingParagraphs = new Set<number>();
  const matchingInsertions = new Set<number>();
  let slot = 0;
  for (let paragraph = -1; paragraph < before.length; paragraph++) {
    if (paragraph >= 0) {
      if (after[slot] === expected[slot]) matchingParagraphs.add(paragraph);
      slot++;
    }
    for (const { position, length } of insertions.get(paragraph) ?? []) {
      const end = slot + length;
      if (expected.slice(slot, end).every((text, offset) => text === after[slot + offset])) {
        matchingInsertions.add(position);
      }
      slot = end;
    }
  }
  if (slot !== expected.length) return positions;
  return positions.filter((position) => {
    const operation = operations[position];
    return operation.kind === "insertParagraph"
      ? !matchingInsertions.has(position)
      : !matchingParagraphs.has(operation.paragraph);
  });
};

const WORD_SEARCH_LIMIT = 255;
const AROUND = 30;

const searchable = (text: string) =>
  text
    .replace(/<jxon:[a-z]+>/g, "  ")
    .split(/\s{2,}/)
    .reduce((longest, part) => (part.length > longest.length ? part : longest), "")
    .slice(0, WORD_SEARCH_LIMIT)
    .trim();

/**
 * Text Word can search for to find an operation's first change, most specific first: the
 * change with some of the text around it, the change alone, then the text beside it. Before
 * the edit is applied the change is what it deletes; afterwards, what it inserts.
 */
export const changeSearchTexts = (segments: DiffSegment[], applied: boolean): string[] => {
  const first = segments.findIndex((segment) => segment.kind !== "same");
  if (first === -1) return [];
  const afterRun = segments.findIndex((segment, index) => index > first && segment.kind === "same");
  const end = afterRun === -1 ? segments.length : afterRun;
  const kept = segments
    .slice(first, end)
    .filter((segment) => segment.kind === (applied ? "insert" : "delete"))
    .map((segment) => segment.text)
    .join("");
  // Elided text is cut at "…"; only the part next to the change is really beside it.
  const before = (segments[first - 1]?.text.split("…").at(-1) ?? "").slice(-AROUND);
  const after = (segments[end]?.text.split("…")[0] ?? "").slice(0, AROUND);
  const candidates = [before + kept + after, kept, before + after, before, after]
    .map(searchable)
    .filter((text) => text.length >= 3 && !text.includes("^"));
  return [...new Set(candidates)];
};

/* #endregion */

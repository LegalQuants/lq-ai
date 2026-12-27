import type { DocumentOperation } from "../docx/docxDocumentEdits";
import { resolveReference } from "../docx/docxDocumentEdits";
import type { LiveDocumentSnapshot } from "./snapshot";

//* The operations a proposal holds, in the flat id-addressed form the document-edits
// endpoint returns (DocumentOperationInput in docs/api/backend-openapi.yaml), and how each
// becomes a DocumentOperation the redline library applies: its paragraph ids, list
// reference or selection turned into indexes in the snapshot the proposal was made for.

// One flat shape for every kind of operation: some providers handle a union in a tool
// schema poorly. editDocumentXml checks the fields each kind needs.
export const DOCUMENT_OPERATION_KINDS = [
  "replace",
  "rewrite",
  "insertParagraph",
  "deleteParagraph",
] as const;

export type DocumentOperationInput = {
  kind: (typeof DOCUMENT_OPERATION_KINDS)[number];
  paragraph?: string;
  ref?: string;
  find?: string;
  replace?: string;
  occurrence?: number;
  text?: string;
  after?: string;
  selection?: string;
};

const STRING_FIELDS = [
  "paragraph",
  "ref",
  "find",
  "replace",
  "text",
  "after",
  "selection",
] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads one operation the model sent, or throws a message the model can act on. */
export const parseDocumentOperationInput = (
  value: unknown,
  at = "operation"
): DocumentOperationInput => {
  if (!isRecord(value)) throw new Error(`${at} must be an object.`);
  const kind = value.kind;
  if (!DOCUMENT_OPERATION_KINDS.includes(kind as DocumentOperationInput["kind"]))
    throw new Error(`${at}.kind must be one of ${DOCUMENT_OPERATION_KINDS.join(", ")}.`);
  const input: DocumentOperationInput = { kind: kind as DocumentOperationInput["kind"] };
  for (const field of STRING_FIELDS) {
    const raw = value[field];
    if (raw === undefined) continue;
    if (typeof raw !== "string") throw new Error(`${at}.${field} must be a string.`);
    input[field] = raw;
  }
  if (value.occurrence !== undefined) {
    const occurrence = value.occurrence;
    if (typeof occurrence !== "number" || !Number.isInteger(occurrence) || occurrence < 1)
      throw new Error(`${at}.occurrence must be a whole number from 1.`);
    input.occurrence = occurrence;
  }
  return input;
};

/** The value of `after` that inserts before the first paragraph. */
export const START = "start";

// A resolved reference or selection must agree with any explicit target. In `after`,
// "start" always denotes the position before the document, never a paragraph id.
const checkTarget = (input: DocumentOperationInput, resolved?: string) => {
  const targets = new Set([input.paragraph, resolved, input.after].filter((x) => x !== undefined));
  if (
    targets.size > 1 ||
    (input.after === START && (input.paragraph !== undefined || resolved !== undefined)) ||
    (input.kind === "insertParagraph" && resolved === START)
  )
    throw new Error("The operation names conflicting paragraph targets.");
};

export const withParagraphTarget = (
  input: DocumentOperationInput,
  id: string
): DocumentOperationInput => {
  checkTarget(input, id);
  return input.kind === "insertParagraph" ? { ...input, after: id } : { ...input, paragraph: id };
};

/**
 * The operation with its `ref` turned into a paragraph id (or `after`, for an insert),
 * looked up in the document as the model saw it.
 */
export const resolveOperationRef = (
  input: DocumentOperationInput,
  snapshot: LiveDocumentSnapshot
): DocumentOperationInput => {
  if (input.ref === undefined) return input;
  const index = resolveReference(
    snapshot.paragraphs.map((paragraph) => paragraph.ref),
    input.ref,
    (at) => snapshot.paragraphs[at].id
  );
  return withParagraphTarget(input, snapshot.paragraphs[index].id);
};

/**
 * The flat operation as a DocumentOperation, with its paragraph ids turned into indexes in
 * the document as the model saw it, or an error the model can act on.
 */
export const toDocumentOperation = (
  input: DocumentOperationInput,
  snapshot: LiveDocumentSnapshot
): DocumentOperation => {
  checkTarget(input);
  const missing = (field: string) => new Error(`A ${input.kind} operation needs "${field}".`);
  const indexOf = (id: string) => {
    const index = snapshot.paragraphs.findIndex((paragraph) => paragraph.id === id);
    if (index < 0)
      throw new Error(`There is no paragraph "${id}" in the document this proposal was made for.`);
    return index;
  };
  if (input.kind === "insertParagraph") {
    if (input.after === undefined) throw missing("after");
    if (input.text === undefined) throw missing("text");
    const after = input.after === START ? -1 : indexOf(input.after);
    return { kind: "insertParagraph", after, text: input.text };
  }
  if (input.paragraph === undefined) throw missing("paragraph");
  const paragraph = indexOf(input.paragraph);
  if (input.kind === "deleteParagraph") return { kind: "deleteParagraph", paragraph };
  if (input.kind === "rewrite") {
    if (input.text === undefined) throw missing("text");
    return { kind: "rewrite", paragraph, text: input.text };
  }
  if (!input.find) throw missing("find");
  if (input.replace === undefined) throw missing("replace");
  return {
    kind: "replace",
    paragraph,
    find: input.find,
    replace: input.replace,
    occurrence: input.occurrence,
  };
};

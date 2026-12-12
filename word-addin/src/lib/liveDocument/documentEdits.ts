import type { ModelDocument } from "./modelDocument";
import { type DocumentOperationInput, parseDocumentOperationInput } from "./operations";
import type { PinnedSelection } from "./selection";

//* The add-in's side of POST /api/v1/word-addin/document-edits: the request it sends and
// the response it reads. The types mirror DocumentEditsCreate and DocumentEditsResponse in
// docs/api/backend-openapi.yaml; tests/fixtures/word_addin_document_edits/ holds an example of each that
// the backend's tests validate with its own models and this module's tests read here.

/** The selection as the request carries it: pinned, with the id operations name it by. */
export type DocumentEditsSelection =
  | { id: string; kind: "text"; paragraph: string; find: string; occurrence: number }
  | { id: string; kind: "paragraphs"; first: string; last: string };

/** What became of one edit proposed on an earlier turn. */
export type EditOutcome = {
  operation: DocumentOperationInput;
  outcome: "applied" | "rejected" | "failed";
  reason?: string;
};

/** One earlier turn. An assistant turn lists the edits it proposed and their outcomes. */
export type HistoryTurn = {
  role: "user" | "assistant";
  text: string;
  edits?: EditOutcome[];
};

export type DocumentEditsCreate = {
  instruction: string;
  document: ModelDocument;
  selection?: DocumentEditsSelection;
  /** Skill names, at most 16. */
  skills?: string[];
  /** Input values per skill. A required document input left empty is bound to `document`. */
  skillInputs?: Record<string, Record<string, unknown>>;
  /** Earlier turns, oldest first, at most 40. */
  history?: HistoryTurn[];
  /** Model alias or id; the server defaults to "smart". */
  model?: string;
};

export type DocumentEditsResponse = {
  /** Markdown for the user. */
  content: string;
  proposal: { reason: string; operations: DocumentOperationInput[] };
  /** Operations the server could not resolve, by position in the model's list. */
  errors: Array<{ operation: number; message: string }>;
};

/** The request's selection, or undefined for one that couldn't be pinned. */
export const toDocumentEditsSelection = (
  id: string,
  pinned: PinnedSelection
): DocumentEditsSelection | undefined => {
  if (pinned.kind === "unmatched") return undefined;
  return { id, ...pinned };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads a response body, or throws naming what is wrong with it. */
export const parseDocumentEditsResponse = (value: unknown): DocumentEditsResponse => {
  if (!isRecord(value)) throw new Error("The response must be an object.");
  const { content, proposal, errors } = value;
  if (typeof content !== "string") throw new Error("content must be a string.");
  if (!isRecord(proposal)) throw new Error("proposal must be an object.");
  if (typeof proposal.reason !== "string") throw new Error("proposal.reason must be a string.");
  if (!Array.isArray(proposal.operations)) throw new Error("proposal.operations must be a list.");
  if (!Array.isArray(errors)) throw new Error("errors must be a list.");
  return {
    content,
    proposal: {
      reason: proposal.reason,
      operations: proposal.operations.map((operation, index) =>
        parseDocumentOperationInput(operation, `proposal.operations[${index}]`)
      ),
    },
    errors: errors.map((error, index) => {
      if (
        !isRecord(error) ||
        typeof error.operation !== "number" ||
        !Number.isInteger(error.operation) ||
        typeof error.message !== "string"
      )
        throw new Error(`errors[${index}] must have a whole-number operation and a message.`);
      return { operation: error.operation, message: error.message };
    }),
  };
};

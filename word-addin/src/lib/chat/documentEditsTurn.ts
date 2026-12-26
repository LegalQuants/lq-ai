import { splitChips } from "@/lib/chat/composerChips";
import {
  type ChatEvent,
  type ChatMessage,
  type ChatRequest,
  defineTool,
  type JsonSchema,
} from "@/lib/chat/chatTypes";
import {
  type DocumentEditsCreate,
  type DocumentEditsResponse,
  type HistoryTurn,
  toDocumentEditsSelection,
} from "@/lib/liveDocument/documentEdits";
import type { ModelDocument } from "@/lib/liveDocument/modelDocument";
import {
  type DocumentOperationInput,
  parseDocumentOperationInput,
} from "@/lib/liveDocument/operations";
import type { PinnedSelection } from "@/lib/liveDocument/selection";

//* One ChatPanel turn over POST /api/v1/word-addin/document-edits. The request carries the
// whole document, the selection the user attached, and recent conversation text. Edit proposals
// and outcomes stay local. The response's proposal becomes one propose_document_edits call,
// which the panel shows as an approval card; applying it happens in the add-in, and nothing
// goes back to the server until the user's next message.

/* #region The edit tool */

export type ProposeDocumentEditsInput = {
  /** One sentence on what these edits do. */
  reason: string;
  operations: DocumentOperationInput[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads a proposal, or throws saying what is wrong with it. */
export const parseProposeDocumentEditsInput = (value: unknown): ProposeDocumentEditsInput => {
  if (!isRecord(value)) throw new Error("The input must be an object.");
  if (typeof value.reason !== "string") throw new Error("reason must be a string.");
  if (!Array.isArray(value.operations) || value.operations.length === 0)
    throw new Error("operations must be a list with at least one operation.");
  return {
    reason: value.reason,
    operations: value.operations.map((operation, index) =>
      parseDocumentOperationInput(operation, `operations[${index}]`)
    ),
  };
};

/** What propose_document_edits returns once the user has decided. */
export type ProposeDocumentEditsOutput = {
  applied?: boolean;
  reviewState?: "approval-requested" | "unverified";
  verified?: number[];
  unverified?: number[];
  message?: string;
  /** Operations that were not made: left out by the user, or invalid. */
  skipped?: Array<{ operation: number; reason: string }>;
  /** Shown on the card instead of "Applied", e.g. "2 of 3 applied". */
  statusLabel?: string;
  statusColor?: string;
};

// The server forces the model's output into this shape; the schema here only describes it.
const inputSchema: JsonSchema = {
  type: "object",
  required: ["reason", "operations"],
  properties: {
    reason: { type: "string" },
    operations: { type: "array", minItems: 1, items: { type: "object" } },
  },
};

export const proposeDocumentEditsTool = defineTool<ProposeDocumentEditsInput>({
  name: "propose_document_edits",
  description: "Edits to the open Word document, made as tracked changes once the user approves.",
  inputSchema,
  parse: parseProposeDocumentEditsInput,
  needsApproval: true,
});

/* #endregion */

/* #region The request */

/** What the panel's subject holds for this connection (withLiveDocument's toContext). */
export type DocumentEditsSubject = {
  document: ModelDocument;
  /** Each selection chip's anchor, by chip id. */
  selections: Record<string, PinnedSelection>;
};

const textOf = (message: ChatMessage) =>
  message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.content)
    .join("");

// Assistant replies with proposals can quote the proposed text in their prose.
// Omit those replies altogether, along with local validation notes and chip contents.
type ConversationText = Pick<HistoryTurn, "role" | "text">;
const historyOf = (messages: ReadonlyArray<ChatMessage>): ConversationText[] =>
  messages.slice(-40).flatMap((message): ConversationText[] => {
    if (
      message.parts.some(
        (part) => part.type === "tool-call" || (part.type === "text" && part.localOnly)
      )
    )
      return [];
    const text = splitChips(textOf(message)).text.trim();
    return text ? [{ role: message.role, text }] : [];
  });

/**
 * The request body for one turn: the last user message as the instruction, with its
 * selection chip sent as `selection`, and the messages before it as `history`.
 */
export const toDocumentEditsRequest = (
  request: ChatRequest,
  options: { skills?: string[]; skillInputs?: Record<string, Record<string, unknown>> } = {}
): DocumentEditsCreate => {
  const subject = request.subject as DocumentEditsSubject;
  const last = request.messages.at(-1);
  const earlier = last?.role === "user" ? request.messages.slice(0, -1) : request.messages;
  const { chips, text } = splitChips(last?.role === "user" ? textOf(last) : "");
  const history = historyOf(earlier);
  let selection: DocumentEditsCreate["selection"];
  for (const chip of chips) {
    if (chip.attributes.kind !== "selection") continue;
    const pinned = chip.attributes.id ? subject.selections[chip.attributes.id] : undefined;
    const sent = pinned ? toDocumentEditsSelection(chip.attributes.id, pinned) : undefined;
    if (!sent || selection) throw new Error("Reselect the text in Word before sending.");
    selection = sent;
  }
  return {
    instruction: text.trim() || "(no message)",
    document: subject.document,
    ...(selection ? { selection } : {}),
    ...(options.skills?.length ? { skills: options.skills } : {}),
    ...(options.skillInputs ? { skillInputs: options.skillInputs } : {}),
    ...(history.length ? { history } : {}),
    ...(request.settings.modelId ? { model: request.settings.modelId } : {}),
  };
};

/* #endregion */

/* #region The response */

let counter = 0;
const callId = () => `edits-${Date.now().toString(36)}-${(counter++).toString(36)}`;

/**
 * The panel events for one response: the answer, a note for each operation the server
 * couldn't use, then the proposal as one propose_document_edits call when it has operations.
 */
export const documentEditsEvents = (
  response: DocumentEditsResponse,
  newId: () => string = callId
): ChatEvent[] => {
  const notes = response.errors.map(
    (error) => `\n\n> Proposed edit ${error.operation + 1} couldn't be used: ${error.message}`
  );
  const body = (response.content.trim() + notes.join("")).trim();
  const { reason, operations } = response.proposal;
  return [
    ...(body
      ? [
          {
            type: "text" as const,
            delta: body,
            ...(notes.length || operations.length ? { localOnly: true } : {}),
          },
        ]
      : []),
    ...(operations.length
      ? [
          {
            type: "tool-call" as const,
            id: newId(),
            name: proposeDocumentEditsTool.name,
            input: { reason, operations },
          },
        ]
      : []),
  ];
};

/* #endregion */

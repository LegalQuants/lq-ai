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
  type EditOutcome,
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
// whole document, the selection the user attached, and the earlier turns with what became
// of each proposed edit. The response's proposal becomes one propose_document_edits call,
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
  applied: boolean;
  message?: string;
  /** Operations that were not made: left out by the user, or invalid. */
  skipped?: Array<{ operation: number; reason: string }>;
  /** Operations the user applied one at a time before approving the rest. */
  appliedSeparately?: number[];
  /** Operations that were written but aren't in the document when it is read back. */
  missing?: number[];
  /** Shown on the card instead of "Applied", e.g. "2 of 3 applied". */
  statusLabel?: string;
  statusColor?: string;
  /** The document after the edits. */
  document?: ModelDocument;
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

/** What became of each operation of one proposal, from the tool's result. */
const outcomesOf = (input: unknown, output: unknown): EditOutcome[] => {
  let proposal: ProposeDocumentEditsInput;
  try {
    proposal = parseProposeDocumentEditsInput(input);
  } catch {
    return [];
  }
  const result = isRecord(output) ? (output as ProposeDocumentEditsOutput) : undefined;
  const skipped = new Map((result?.skipped ?? []).map((s) => [s.operation, s.reason]));
  const missing = new Set(result?.missing ?? []);
  const appliedSeparately = new Set(result?.appliedSeparately ?? []);
  const notApplied =
    result === undefined
      ? "The user didn't decide."
      : typeof (output as { error?: unknown }).error === "string"
        ? String((output as { error: string }).error)
        : (result.message ?? "Not applied.");
  return proposal.operations.map((operation, index): EditOutcome => {
    if (appliedSeparately.has(index)) return { operation, outcome: "applied" };
    const left = skipped.get(index);
    if (left !== undefined)
      return {
        operation,
        outcome: left === "The user left it out." ? "rejected" : "failed",
        reason: left,
      };
    if (missing.has(index))
      return { operation, outcome: "failed", reason: "Written, but not in the document." };
    if (result?.applied) return { operation, outcome: "applied" };
    return {
      operation,
      outcome: notApplied === "The user rejected it." ? "rejected" : "failed",
      reason: notApplied,
    };
  });
};

// DocumentEditsCreate.history accepts at most 40 messages, excluding the new instruction.
const MAX_HISTORY = 40;

/** Earlier turns, with each assistant turn's proposed edits and their outcomes. */
const historyOf = (messages: ReadonlyArray<ChatMessage>): HistoryTurn[] =>
  messages.slice(-MAX_HISTORY).map((message) => {
    const text = splitChips(textOf(message)).text.trim();
    if (message.role !== "assistant") return { role: "user", text };
    const edits = message.parts.flatMap((part) =>
      part.type === "tool-call" && part.name === proposeDocumentEditsTool.name
        ? outcomesOf(part.input, part.output)
        : []
    );
    return { role: "assistant", text, ...(edits.length ? { edits } : {}) };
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
  const notes: string[] = [];
  let selection: DocumentEditsCreate["selection"];
  for (const chip of chips) {
    if (chip.attributes.kind !== "selection") continue;
    const pinned = chip.attributes.id ? subject.selections[chip.attributes.id] : undefined;
    const sent = pinned ? toDocumentEditsSelection(chip.attributes.id, pinned) : undefined;
    if (sent) selection = sent;
    else
      notes.push(
        `(The user selected "${chip.text}" in Word, but it couldn't be matched to the ` +
          `document: ${chip.attributes.reason ?? "it isn't in the document as read"}.)`
      );
  }
  return {
    instruction: [text.trim(), ...notes].filter(Boolean).join("\n\n") || "(no message)",
    document: subject.document,
    ...(selection ? { selection } : {}),
    ...(options.skills?.length ? { skills: options.skills } : {}),
    ...(options.skillInputs ? { skillInputs: options.skillInputs } : {}),
    ...(earlier.length ? { history: historyOf(earlier) } : {}),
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
    ...(body ? [{ type: "text" as const, delta: body }] : []),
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

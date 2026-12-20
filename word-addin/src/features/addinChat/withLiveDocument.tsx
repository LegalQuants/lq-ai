import type { ReactNode } from "react";
import type { ChatDomain, ChatTool, ToolPreviewProps } from "@/components/chatPanel/chatPanelTypes";
import { messageOf } from "@/lib/chat/chatRun";
import {
  type DocumentOperation,
  missingDocumentEdits,
  rebaseOperation,
  textsAfterEditsInOrder,
} from "@/lib/docx/docxDocumentEdits";
import {
  type DocumentEditsSubject,
  parseProposeDocumentEditsInput,
  proposeDocumentEditsTool,
  type ProposeDocumentEditsInput,
  type ProposeDocumentEditsOutput,
} from "@/lib/chat/documentEditsTurn";
import { toModelDocument } from "@/lib/liveDocument/modelDocument";
import { editActiveWordDocument, editActiveWordDocumentInOrder } from "@/word/WordDocx";
import {
  DocumentEditProposal,
  type ProposalChoice,
  type ProposalChoices,
  resolveProposedChange,
} from "@/features/addinChat/DocumentEditProposal";
import type { LiveDocument } from "@/features/addinChat/useLiveDocument";

//* Adds the open Word document to any chat domain. Every message carries the whole document
// (toContext), so the model needs no tools to read it; the one tool is the edit proposal the
// document-edits response becomes. It runs here, in the add-in, only after the user approves
// it in its card, checks the document still has the text the proposal was made for, and
// reads the document again afterwards; its result carries the whole document as it is now. The card lets the user uncheck
// operations, and only the checked ones are made. A row can also be applied on its own before
// the proposal is approved (applyOne). Every row resolves against the document the proposal
// was made for, since an edited paragraph gets a new id, and is then moved past what the
// earlier rows inserted (rebaseOperation). Apply makes the checked rows the same way, one
// after another against the text the earlier ones left (editDocumentXmlInOrder), so two rows
// that touch the same words both go in, and a row that can't be made is reported as skipped
// instead of stopping the others.

/**
 * More document tools, for one kind of document. Called once per conversation with the
 * document; keep it a module constant so the domain isn't rebuilt.
 */
export type LiveDocumentExtension = (document: LiveDocument) => {
  tools: ReadonlyArray<ChatTool>;
  previews?: Record<string, (props: ToolPreviewProps<unknown>) => ReactNode>;
};

const parseOrUndefined = <I,>(parse: (input: unknown) => I, input: unknown) => {
  try {
    return parse(input);
  } catch {
    return undefined;
  }
};

/**
 * `domain` with the open document added: its tools, previews and commands, plus the
 * document's and the extensions'. `id` names the server handler that knows the document
 * tools, which can differ from the domain's own. T stays the domain's; the document is
 * reached through `document`.
 */
export const withLiveDocument = <T,>(
  id: string,
  domain: ChatDomain<T>,
  document: LiveDocument,
  extensions: ReadonlyArray<LiveDocumentExtension> = []
): ChatDomain<T> => {
  const { selections } = document;
  const extended = extensions.map((extension) => extension(document));
  const choices: ProposalChoices = new Map();
  const choiceFor = (toolCallId: string): ProposalChoice => {
    const existing = choices.get(toolCallId);
    if (existing) return existing;
    const created: ProposalChoice = {
      before: document.current(),
      excluded: new Set<number>(),
      appliedOne: new Set<number>(),
      appliedOps: [],
    };
    choices.set(toolCallId, created);
    return created;
  };
  /** Makes one operation of a proposal now, ahead of the rest. Throws when it can't. */
  const applyOne = async (
    toolCallId: string,
    input: ProposeDocumentEditsInput,
    index: number
  ): Promise<void> => {
    const proposed = input.operations[index];
    if (!proposed) throw new Error(`There is no change ${index}.`);
    const choice = choiceFor(toolCallId);
    // Resolved against the document the proposal was made for, where all its ids are, then
    // moved to where it is now that the earlier rows are in.
    const { operation, preview } = resolveProposedChange(proposed, choice.before, selections);
    if (!operation)
      throw new Error(preview.kind === "error" ? preview.message : "It can't be made.");
    const original = choice.before.paragraphs.map((paragraph) => paragraph.text);
    const expected = textsAfterEditsInOrder(original, choice.appliedOps);
    const rebased = rebaseOperation(operation, choice.appliedOps);
    const wrote = await editActiveWordDocument([rebased], document.author(), expected);
    if (!wrote) throw new Error("Word's document didn't change.");
    const after = await document.read();
    const texts = after.paragraphs.map((paragraph) => paragraph.text);
    if (missingDocumentEdits(expected, texts, [rebased]).length)
      throw new Error("The change was written, but it isn't in the document.");
    choice.appliedOps.push(operation);
    choice.appliedOne.add(index);
  };
  return {
    ...domain,
    id,
    // The whole document, as last read: each message reads it before it goes.
    toContext: (value): DocumentEditsSubject & { domain: unknown } => ({
      domain: domain.toContext(value),
      document: toModelDocument(document.current()),
      selections: Object.fromEntries(selections),
    }),

    createTools: (host) => [
      ...domain.createTools(host),
      ...extended.flatMap((extension) => extension.tools),
      proposeDocumentEditsTool.client(
        async (input, context): Promise<ProposeDocumentEditsOutput> => {
          const choice = choiceFor(context.toolCallId);
          const { before, appliedOps } = choice;
          // Rows applied on their own are already in; the rest are moved to where they are now.
          const appliedSeparately = [...choice.appliedOne].sort((a, b) => a - b);
          const earlier = appliedSeparately.length ? { appliedSeparately } : {};
          const skipped: { operation: number; reason: string }[] = [];
          // Each chosen operation with its position in the proposal.
          const chosen = input.operations.flatMap(
            (proposed, index): { operation: DocumentOperation; index: number }[] => {
              if (choice.appliedOne.has(index)) return [];
              if (choice.excluded.has(index)) {
                skipped.push({ operation: index, reason: "The user left it out." });
                return [];
              }
              const { operation, preview } = resolveProposedChange(proposed, before, selections);
              if (!operation) {
                const reason = preview.kind === "error" ? preview.message : "It can't be made.";
                skipped.push({ operation: index, reason });
                return [];
              }
              return [{ operation, index }];
            }
          );
          if (!chosen.length)
            return appliedSeparately.length
              ? {
                  applied: true,
                  // Each previous individual apply already read back and verified this row.
                  document: toModelDocument(document.current()),
                  ...earlier,
                  ...(skipped.length ? { skipped } : {}),
                }
              : { applied: false, message: "No change was made.", skipped };
          try {
            // Addressed to the document as it is now that the rows applied on their own are in.
            const operations = chosen.map((item) => rebaseOperation(item.operation, appliedOps));
            const expected = textsAfterEditsInOrder(
              before.paragraphs.map((paragraph) => paragraph.text),
              appliedOps
            );
            const written = await editActiveWordDocumentInOrder(
              operations,
              document.author(),
              expected
            );
            // A row that couldn't be made is skipped with its reason; the others still went in.
            choice.failed = new Map(
              written.failed.map(({ position, reason }) => [chosen[position].index, reason])
            );
            for (const { position, reason } of written.failed)
              skipped.push({ operation: chosen[position].index, reason });
            skipped.sort((a, b) => a.operation - b.operation);
            if (!written.wrote)
              return {
                applied: false,
                message: written.failed.length
                  ? "None of the changes could be made."
                  : "Word's document didn't change.",
                ...earlier,
                skipped,
              };
            choice.applied = true;
            // Read back, so the card says only what is really in the document.
            const after = await document.read();
            const made = written.applied.map((position) => operations[position]);
            const missing = missingDocumentEdits(
              expected,
              after.paragraphs.map((paragraph) => paragraph.text),
              made
            ).map((position) => chosen[written.applied[position]].index);
            choice.missing = new Set(missing);
            const extra = {
              ...earlier,
              ...(skipped.length ? { skipped } : {}),
              ...(missing.length ? { missing } : {}),
            };
            const model = toModelDocument(after);
            const landed = written.applied.length - missing.length;
            if (landed === 0)
              return {
                applied: false,
                message: "The edits were written, but none of them is in the document.",
                document: model,
                ...extra,
              };
            if (landed < chosen.length)
              return {
                applied: true,
                statusLabel: `${landed} of ${chosen.length} applied`,
                statusColor: "orange",
                document: model,
                ...extra,
              };
            return { applied: true, document: model, ...extra };
          } catch (error) {
            return { applied: false, message: messageOf(error), ...earlier, skipped };
          }
        },
        ({ toolCallId }) => {
          const applied = choices.get(toolCallId)?.appliedOne;
          if (!applied?.size) return undefined;
          return {
            applied: false,
            message: "The user rejected it.",
            appliedSeparately: [...applied],
            statusLabel: applied.size + " applied · rest rejected",
          };
        }
      ),
    ],

    previews: {
      ...domain.previews,
      ...Object.assign({}, ...extended.map((extension) => extension.previews ?? {})),
      [proposeDocumentEditsTool.name]: ({ input, toolCallId, awaitingApproval }) => {
        const parsed = parseOrUndefined(parseProposeDocumentEditsInput, input);
        if (!parsed) return null;
        return (
          <DocumentEditProposal
            input={parsed}
            choice={choiceFor(toolCallId)}
            selections={selections}
            awaitingApproval={awaitingApproval}
            onApplyOne={(index) => applyOne(toolCallId, parsed, index)}
          />
        );
      },
    },

    commands: [
      ...(domain.commands ?? []),
      {
        kind: "prompt",
        id: "read",
        label: "read",
        description: "Read the document again",
        group: "Document",
        prompt: "Read the document again and tell me what changed.",
      },
    ],
  };
};

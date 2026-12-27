import type { ReactNode } from "react";
import type { ChatDomain, ChatTool, ToolPreviewProps } from "@/components/chatPanel/chatPanelTypes";
import { messageOf, toolCallsOf } from "@/lib/chat/chatRun";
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
  type ProposeDocumentEditsOutput,
} from "@/lib/chat/documentEditsTurn";
import { toModelDocument } from "@/lib/liveDocument/modelDocument";
import { editActiveWordDocumentInOrder, readTrackingMode } from "@/word/WordDocx";
import {
  DocumentEditProposal,
  type ProposalChoice,
  type Selections,
  resolveProposedChange,
} from "@/features/addinChat/DocumentEditProposal";
import type { LiveDocument } from "@/features/addinChat/useLiveDocument";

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
  const extended = extensions.map((extension) => extension(document));
  type Row = { index: number; original: DocumentOperation; operation: DocumentOperation };
  type Review = ProposalChoice & {
    selections: Selections;
    pending?: {
      before: string[];
      rows: Row[];
      single: boolean;
      originalMode?: Word.Document["changeTrackingMode"];
    };
  };
  const choices = new Map<string, Review>();

  const start = (toolCallId: string) => {
    if (!choices.has(toolCallId)) {
      choices.set(toolCallId, {
        before: document.current(),
        selections: new Map(document.selections),
        excluded: new Set(),
        verified: new Set(),
        failed: new Map(),
        appliedOps: [],
      });
    }
  };

  const review = proposeDocumentEditsTool.client(
    async (input, { toolCallId, action }): Promise<ProposeDocumentEditsOutput> => {
      const choice = choices.get(toolCallId);
      if (!choice) throw new Error("This proposal is no longer available.");
      const permitted = document.canAccess;
      const count = input.operations.length;
      const result = (single: boolean, message?: string): ProposeDocumentEditsOutput => {
        const verified = [...choice.verified].sort((a, b) => a - b);
        const skipped = Array.from(choice.failed, ([operation, reason]) => ({ operation, reason }));
        const remaining = single && verified.length < count;
        if (!remaining) choices.delete(toolCallId);
        return {
          verified,
          skipped,
          applied: verified.length > 0,
          ...(remaining ? { reviewState: "approval-requested" } : {}),
          ...(message ? { message } : {}),
          ...(verified.length && verified.length < count
            ? { statusLabel: verified.length + " of " + count + " applied" }
            : {}),
        };
      };

      // Both row and group approvals use the same write path. Once queued,
      // the sole permitted action is a read. Never reissue the operations.
      if (!choice.pending) {
        if (action === "check") throw new Error("There is no write to check.");
        const single = typeof action === "number";
        const original = choice.before.paragraphs.map((p) => p.text);
        const expected = textsAfterEditsInOrder(original, choice.appliedOps);
        const rows: Row[] = [];
        input.operations.forEach((proposed, index) => {
          if ((single && action !== index) || choice.verified.has(index)) return;
          if (choice.excluded.has(index)) {
            if (!single) choice.failed.set(index, "Left out of the approval.");
            return;
          }
          const { operation, preview } = resolveProposedChange(
            proposed,
            choice.before,
            choice.selections
          );
          if (!operation) {
            choice.failed.set(
              index,
              preview.kind === "error" ? preview.message : "Invalid change."
            );
            return;
          }
          try {
            rows.push({
              index,
              original: operation,
              operation: rebaseOperation(operation, choice.appliedOps, original),
            });
            choice.failed.delete(index);
          } catch (failure) {
            choice.failed.set(index, messageOf(failure));
          }
        });
        if (!rows.length) return result(single, "No additional changes were made.");
        if (!permitted())
          return result(true, "Access expired before the write. Review this change again.");
        try {
          const written = await editActiveWordDocumentInOrder(
            rows.map((row) => row.operation),
            document.author(),
            expected,
            permitted
          );
          for (const { position, reason } of written.failed) {
            choice.failed.set(rows[position].index, reason);
          }
          if (!written.wrote) return result(single, "Word did not apply any more changes.");
          choice.pending = {
            before: expected,
            rows: written.applied.map((position) => rows[position]),
            single,
            originalMode: written.uncertain ? written.originalMode : undefined,
          };
          if (written.uncertain) return uncertain(choice, "Word interrupted the write.");
        } catch (failure) {
          return result(single || !permitted(), messageOf(failure));
        }
      }

      const pending = choice.pending;
      if (!permitted()) return uncertain(choice, "Document access is paused.");
      if (pending.originalMode !== undefined) {
        try {
          if ((await readTrackingMode(permitted)) !== pending.originalMode)
            return uncertain(choice, "Word has not confirmed the original tracking mode.");
        } catch {
          return uncertain(choice, "Word could not read the tracking mode.");
        }
      }
      try {
        if (!permitted()) return uncertain(choice, "Document access is paused.");
        const after = await document.read();
        if (!permitted()) return uncertain(choice, "Document access is paused.");
        const missing = missingDocumentEdits(
          pending.before,
          after.paragraphs.map((p) => p.text),
          pending.rows.map((row) => row.operation)
        );
        if (missing.length)
          return uncertain(choice, "The document does not match the expected changes.");
      } catch {
        return uncertain(choice, "Word could not read back the changes.");
      }
      for (const row of pending.rows) {
        choice.verified.add(row.index);
        choice.appliedOps.push(row.original);
      }
      choice.pending = undefined;
      choice.unverified = undefined;
      return result(pending.single);
    },
    ({ toolCallId }): ProposeDocumentEditsOutput | undefined => {
      const choice = choices.get(toolCallId);
      choices.delete(toolCallId);
      if (!choice?.verified.size) return undefined;
      const verified = [...choice.verified];
      return { applied: true, verified, statusLabel: verified.length + " applied · rest rejected" };
    }
  );

  function uncertain(choice: Review, message: string): ProposeDocumentEditsOutput {
    const mode = choice.pending?.originalMode;
    choice.unverified = new Set(choice.pending?.rows.map((row) => row.index));
    return {
      reviewState: "unverified",
      verified: [...choice.verified],
      unverified: [...choice.unverified],
      message:
        message +
        (mode !== undefined ? ` Check the original Track Changes setting in Word (${mode}).` : "") +
        " Inspect the changes in Word. Choose Check again to reread without applying edits.",
    };
  }

  return {
    ...domain,
    id,
    onSubmit: document.retainSelection,
    onProposal(call) {
      if (call.name === proposeDocumentEditsTool.name) start(call.id);
      domain.onProposal?.(call);
    },
    discard(removed, clear) {
      if (clear) {
        choices.clear();
        document.selections.clear();
        document.clearSelection?.();
      } else {
        for (const call of removed.flatMap(toolCallsOf)) choices.delete(call.id);
      }
      domain.discard?.(removed, clear);
    },
    toContext: (value): DocumentEditsSubject & { domain: unknown } => ({
      domain: domain.toContext(value),
      document: toModelDocument(document.current()),
      selections: Object.fromEntries(document.selections),
    }),
    createTools: (host) => [
      ...domain.createTools(host),
      ...extended.flatMap((extension) => extension.tools),
      {
        ...review,
        stateAfter: (output) => (output as ProposeDocumentEditsOutput).reviewState ?? "complete",
      },
    ],
    previews: {
      ...domain.previews,
      ...Object.assign({}, ...extended.map((extension) => extension.previews ?? {})),
      [proposeDocumentEditsTool.name]: ({
        input,
        toolCallId,
        awaitingApproval,
        complete,
        output,
        onApplyOne,
      }) => {
        const parsed = parseOrUndefined(parseProposeDocumentEditsInput, input);
        if (!parsed) return null;
        if (complete) {
          const result = output as ProposeDocumentEditsOutput | undefined;
          return (
            <div>
              {parsed.reason}
              {result?.skipped?.map(({ operation, reason }) => (
                <div key={operation}>
                  Change {operation + 1} skipped. {reason}
                </div>
              ))}
            </div>
          );
        }
        const choice = choices.get(toolCallId);
        if (!choice) return <span>{parsed.reason}</span>;
        return (
          <DocumentEditProposal
            input={parsed}
            choice={choice}
            canAccess={document.canAccess}
            selections={choice.selections}
            awaitingApproval={awaitingApproval}
            onApplyOne={onApplyOne}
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

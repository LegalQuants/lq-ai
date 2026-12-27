import {
  ActionIcon,
  Anchor,
  Box,
  Button,
  Checkbox,
  Group,
  Stack,
  Table,
  Text,
} from "@mantine/core";
import { useState, type FC } from "react";
import { actions } from "@/actions";
import { Icon } from "@/components/Icon";
import {
  changeSearchTexts,
  type DiffSegment,
  type DocumentOperation,
  type OperationPreview,
  previewDocumentOperation,
  rebaseOperation,
  textsAfterEditsInOrder,
} from "@/lib/docx/docxDocumentEdits";
import type { ProposeDocumentEditsInput } from "@/lib/chat/documentEditsTurn";
import {
  type DocumentOperationInput,
  resolveOperationRef,
  toDocumentOperation,
} from "@/lib/liveDocument/operations";
import { type PinnedSelection, resolveOperationSelection } from "@/lib/liveDocument/selection";
import type { LiveDocumentSnapshot } from "@/lib/liveDocument/snapshot";
import { scrollToParagraph } from "@/word/Word";

// The body of a propose_document_edits approval card: a compact table, one row per
// operation with a checkbox, so the user can apply some of a proposal. The paragraph column
// stays narrow and the diff takes the rest, ending in a button that finds the change in Word.
//
// A checked row can also be applied on its own straight away, with the Apply beside its search
// button; the card's Apply then makes only the rows still waiting.
//
// The choice outlives this component (the card re-renders as the thread streams), so it is
// kept in a ProposalChoices the domain owns, keyed by tool call id, where the tool reads
// it when Apply is pressed.

export type ProposalChoice = {
  /** The document when the proposal arrived, so the diff still reads after applying. */
  before: LiveDocumentSnapshot;
  /** Positions in `operations` the user unchecked. */
  excluded: Set<number>;
  verified: Set<number>;
  /** Verified original operations in approval order. */
  appliedOps: DocumentOperation[];
  failed: Map<number, string>;
  unverified?: Set<number>;
};

/** One proposed operation, resolved against the document: `operation` is absent on an error. */
export type ProposedChange = { operation?: DocumentOperation; preview: OperationPreview };

/** Selections the user attached, by the id the model names them with. */
export type Selections = ReadonlyMap<string, PinnedSelection>;

/**
 * Resolves the operation's ref or selection and previews it; an incomplete operation is an
 * error preview.
 */
export const resolveProposedChange = (
  input: DocumentOperationInput,
  before: LiveDocumentSnapshot,
  selections: Selections
): ProposedChange => {
  try {
    const resolved = resolveOperationSelection(resolveOperationRef(input, before), selections);
    const operation = toDocumentOperation(resolved, before);
    const texts = before.paragraphs.map((paragraph) => paragraph.text);
    const preview = previewDocumentOperation(texts, operation);
    return preview.kind === "error" ? { preview } : { operation, preview };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { preview: { kind: "error", message } };
  }
};

/** "§6.a.(i)" for a numbered paragraph; "paragraph" for any other, since its id means nothing to the user. */
const paragraphName = (index: number, before: LiveDocumentSnapshot) =>
  before.paragraphs[index]?.ref ?? "paragraph";

const titleOf = (
  input: DocumentOperationInput,
  change: ProposedChange,
  before: LiveDocumentSnapshot
) => {
  const operation = change.operation;
  const verb = {
    replace: "Edit",
    rewrite: "Rewrite",
    deleteParagraph: "Delete",
    insertParagraph: "New ¶ after",
  }[input.kind];
  if (!operation) return `${verb} ${input.ref ?? (input.selection ? "selection" : "paragraph")}`;
  if (input.selection && operation.kind !== "insertParagraph")
    return `${verb} selection in ${paragraphName(operation.paragraph, before)}`;
  if (operation.kind === "insertParagraph")
    return operation.after === -1
      ? "New ¶ at the start"
      : `${verb} ${paragraphName(operation.after, before)}`;
  return `${verb} ${paragraphName(operation.paragraph, before)}`;
};

// The paragraph a change is about, in the document as it was read.
const targetOf = (operation: DocumentOperation) =>
  operation.kind === "insertParagraph" ? operation.after : operation.paragraph;

// Text Word can search for to find the paragraph: the start of it, without placeholders.
// Word's search takes at most 255 characters.
const searchTextOf = (text: string) =>
  text
    .replace(/<jxon:[a-z]+>/g, " ")
    .split(/\s{2,}/)[0]
    .slice(0, 80)
    .trim();

// Keep insertions and deletions distinct even when the host suppresses colours.
export const Segment: FC<{ segment: DiffSegment }> = ({ segment }) =>
  segment.kind === "same" ? (
    segment.text
  ) : segment.kind === "delete" ? (
    <del className="lq-change">{segment.text}</del>
  ) : (
    <ins className="lq-change">{segment.text}</ins>
  );

/**
 * What the narrow column shows: the paragraph's list number ("§6.a.(i)"), "start" or "sel.".
 * Empty for a paragraph without a number: its id is a hash that means nothing to the user.
 */
const whereOf = (
  input: DocumentOperationInput,
  change: ProposedChange,
  before: LiveDocumentSnapshot
) => {
  const operation = change.operation;
  if (!operation) return input.ref ?? (input.selection ? "sel." : "");
  const index = targetOf(operation);
  if (index === -1) return "start";
  return before.paragraphs[index]?.ref ?? "";
};

/** Shown for an operation that isn't an edit in place. */
const verbOf = (input: DocumentOperationInput) =>
  input.kind === "deleteParagraph"
    ? "delete"
    : input.kind === "insertParagraph"
      ? "new after"
      : undefined;

type Props = {
  input: ProposeDocumentEditsInput;
  choice: ProposalChoice;
  canAccess: () => boolean;
  selections: Selections;
  awaitingApproval: boolean;
  /** Runs through the same session guard as the group decision. */
  onApplyOne?: (index: number) => void;
};

export const DocumentEditProposal: FC<Props> = ({
  input,
  choice,
  canAccess,
  selections,
  awaitingApproval,
  onApplyOne,
}) => {
  // Mirrors choice.excluded, which the tool reads; this copy only makes the card re-render.
  const [excluded, setExcluded] = useState(() => new Set(choice.excluded));
  const update = (next: Set<number>) => {
    choice.excluded = next;
    setExcluded(next);
  };
  const changes = input.operations.map((operation) =>
    resolveProposedChange(operation, choice.before, selections)
  );
  // The narrow column only when some row has a number or a verb to show in it.
  const wheres = changes.map((change, index) =>
    whereOf(input.operations[index], change, choice.before)
  );
  const showWhere = wheres.some((where, index) => where || verbOf(input.operations[index]));
  // An operation that would fail is left out rather than failing the whole proposal.
  const isChecked = (index: number) => !!changes[index].operation && !excluded.has(index);
  const isDone = (index: number) => choice.verified.has(index);
  const checkedCount = changes.filter((_, index) => isChecked(index) && !isDone(index)).length;
  const doneCount = choice.verified.size;
  const toggle = (index: number) => {
    const next = new Set(excluded);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    update(next);
  };

  // Once applied, every inserted paragraph above a target pushes it down by one in Word.
  // Deleted paragraphs stay until the deletion is accepted, so they don't move anything.
  const insertedAbove = (index: number) =>
    changes.reduce((count, { operation }, position) => {
      if (!isDone(position) || operation?.kind !== "insertParagraph") return count;
      return operation.after < index ? count + operation.text.split(/\r?\n/).length : count;
    }, 0);
  const locate = async ({ operation, preview }: ProposedChange, row: number) => {
    if (!operation || !canAccess()) return;
    const target = targetOf(operation);
    const isInsert = operation.kind === "insertParagraph";
    const applied = isDone(row);
    if (operation.kind === "replace" && !applied) {
      // Follow the same occurrence through earlier approvals as the writer does.
      const original = choice.before.paragraphs.map((p) => p.text);
      const rebased = rebaseOperation(operation, choice.appliedOps, original);
      if (rebased.kind !== "replace") return;
      const expected = textsAfterEditsInOrder(original, choice.appliedOps);
      return scrollToParagraph(
        rebased.paragraph,
        {
          find: rebased.find,
          occurrence: rebased.occurrence,
          expected: expected[rebased.paragraph],
        },
        canAccess
      );
    }
    // The change itself first; before applying, the paragraph's opening as a last resort.
    const changed = preview.kind === "error" ? [] : changeSearchTexts(preview.segments, applied);
    const opening = applied ? [] : [searchTextOf(choice.before.paragraphs[target]?.text ?? "")];
    const index =
      applied && isInsert
        ? target + insertedAbove(target) + 1
        : Math.max(target, 0) + insertedAbove(target);
    return scrollToParagraph(index, [...changed, ...opening], canAccess);
  };
  const show = (change: ProposedChange, row: number) => {
    locate(change, row).catch((error: unknown) => {
      if (canAccess())
        actions.showErrorNotification(
          "Could not locate this change",
          error instanceof Error ? error.message : String(error)
        );
    });
  };

  return (
    <Stack gap={2}>
      <Text size="xs">{input.reason}</Text>
      {input.operations.length > 1 && (
        <Group gap={8} justify="space-between">
          <Text size="xs" c="dimmed">
            {awaitingApproval
              ? `${checkedCount} of ${input.operations.length} selected`
              : `${checkedCount} of ${input.operations.length} changes chosen`}
            {doneCount > 0 && ` · ${doneCount} applied already`}
          </Text>
          {awaitingApproval && (
            <Group gap={8}>
              <Anchor component="button" size="xs" onClick={() => update(new Set())}>
                All
              </Anchor>
              <Anchor
                component="button"
                size="xs"
                onClick={() => update(new Set(input.operations.map((_, index) => index)))}
              >
                None
              </Anchor>
            </Group>
          )}
        </Group>
      )}
      <Table
        withTableBorder
        withRowBorders
        verticalSpacing={1}
        horizontalSpacing={4}
        fz="xs"
        layout="auto"
      >
        <Table.Tbody>
          {changes.map((change, index) => {
            const operationInput = input.operations[index];
            const title = titleOf(operationInput, change, choice.before);
            const verb = verbOf(operationInput);
            const dimmed = !isChecked(index) && !isDone(index);
            return (
              <Table.Tr key={index} style={dimmed ? { opacity: 0.5 } : undefined}>
                <Table.Td w={22} style={{ verticalAlign: "top" }}>
                  <Checkbox
                    size="xs"
                    mt={2}
                    checked={isDone(index) || isChecked(index)}
                    disabled={!awaitingApproval || !change.operation || isDone(index)}
                    onChange={() => toggle(index)}
                    aria-label={title}
                  />
                </Table.Td>
                {showWhere && (
                  <Table.Td style={{ verticalAlign: "top", whiteSpace: "nowrap" }}>
                    <Text size="xs" title={title}>
                      {wheres[index]}
                      {verb && (
                        <Text span inherit c="dimmed">
                          {wheres[index] ? " " : ""}
                          {verb}
                        </Text>
                      )}
                    </Text>
                  </Table.Td>
                )}
                <Table.Td style={{ width: "100%" }}>
                  {change.preview.kind === "error" ? (
                    <Text size="xs" c="red">
                      Won&apos;t apply: {change.preview.message}
                    </Text>
                  ) : (
                    <Text size="xs" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                      {choice.unverified?.has(index) && (
                        <Text span inherit fw={600}>
                          Unverified.{" "}
                        </Text>
                      )}
                      {choice.failed.has(index) && (
                        <Text span inherit c="red" fw={600} title={choice.failed.get(index)}>
                          Skipped. {choice.failed.get(index)}{" "}
                        </Text>
                      )}
                      {change.preview.segments.map((segment, position) => (
                        <Segment key={position} segment={segment} />
                      ))}
                      {/* The row's controls, kept together: the line can break before them, not between. */}
                      {change.operation && (
                        <Box
                          component="span"
                          ml={4}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 2,
                            whiteSpace: "nowrap",
                            verticalAlign: "middle",
                          }}
                        >
                          <ActionIcon
                            type="button"
                            size={30}
                            variant="subtle"
                            color="gray"
                            onClick={() => show(change, index)}
                            title="Show in the document"
                            aria-label={"Show change " + (index + 1) + " in the document"}
                          >
                            <Icon.Search size={12} />
                          </ActionIcon>
                          {isDone(index) ? (
                            <Box
                              component="span"
                              title="Applied"
                              style={{ display: "inline-flex" }}
                            >
                              <Icon.Check size={10} />
                            </Box>
                          ) : (
                            awaitingApproval &&
                            onApplyOne &&
                            isChecked(index) && (
                              <Button
                                size="compact-sm"
                                mih={30}
                                type="button"
                                variant="subtle"
                                onClick={() => onApplyOne(index)}
                                title="Apply this change now"
                                aria-label={"Apply change " + (index + 1) + " now"}
                              >
                                Apply
                              </Button>
                            )
                          )}
                        </Box>
                      )}
                    </Text>
                  )}
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
    </Stack>
  );
};

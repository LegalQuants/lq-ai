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
  /** Set by the tool once the checked operations are in the document. */
  applied?: boolean;
  /** Set by the tool: positions it wrote that weren't there when it read the document back. */
  missing?: Set<number>;
  /** Set by the tool: positions it couldn't make when applying, with why. */
  failed?: Map<number, string>;
  /** Positions the user applied on their own before approving; Apply leaves them out. */
  appliedOne: Set<number>;
  /** Those rows' operations, against `before`, in the order they went in. */
  appliedOps: DocumentOperation[];
};
export type ProposalChoices = Map<string, ProposalChoice>;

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

// Changes are shaded rather than coloured: red and green text is hard to read at this size.
// The light variants follow the colour scheme. A deletion keeps its strikethrough, so it
// still reads as one without the colour.
export const Segment: FC<{ segment: DiffSegment }> = ({ segment }) =>
  segment.kind === "same" ? (
    segment.text
  ) : (
    <Text
      span
      inherit
      bg={
        segment.kind === "delete"
          ? "var(--mantine-color-red-light)"
          : "var(--mantine-color-green-light)"
      }
      td={segment.kind === "delete" ? "line-through" : undefined}
      style={{ borderRadius: "var(--mantine-radius-xs)" }}
    >
      {segment.text}
    </Text>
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
  selections: Selections;
  awaitingApproval: boolean;
  /** Applies one row now, ahead of the rest; rejects with the reason it couldn't. */
  onApplyOne?: (index: number) => Promise<void>;
};

export const DocumentEditProposal: FC<Props> = ({
  input,
  choice,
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
  // Rows applied on their own; the state copy only makes the card re-render.
  const [, setAppliedCount] = useState(choice.appliedOne.size);
  const [applying, setApplying] = useState<number | undefined>();
  const isDone = (index: number) => choice.appliedOne.has(index);
  const checkedCount = changes.filter((_, index) => isChecked(index) && !isDone(index)).length;
  const doneCount = choice.appliedOne.size;
  const applyOne = (index: number) => {
    if (!onApplyOne || applying !== undefined) return;
    setApplying(index);
    onApplyOne(index)
      .then(() => setAppliedCount(choice.appliedOne.size))
      .catch((error: unknown) =>
        actions.showErrorNotification("Could not apply the change", String(error))
      )
      .finally(() => setApplying(undefined));
  };
  const toggle = (index: number) => {
    const next = new Set(excluded);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    update(next);
  };

  // Once applied, every inserted paragraph above a target pushes it down by one in Word.
  // Deleted paragraphs stay until the deletion is accepted, so they don't move anything.
  const insertedAbove = (index: number) =>
    choice.applied
      ? changes.reduce((count, { operation }, position) => {
          if (!isChecked(position) || operation?.kind !== "insertParagraph") return count;
          return operation.after < index ? count + operation.text.split(/\r?\n/).length : count;
        }, 0)
      : 0;
  const locate = ({ operation, preview }: ProposedChange, row: number) => {
    if (!operation) return;
    const target = targetOf(operation);
    const isInsert = operation.kind === "insertParagraph";
    const applied = !!choice.applied || isDone(row);
    // The change itself first; before applying, the paragraph's opening as a last resort.
    const changed = preview.kind === "error" ? [] : changeSearchTexts(preview.segments, applied);
    const opening = applied ? [] : [searchTextOf(choice.before.paragraphs[target]?.text ?? "")];
    const index =
      choice.applied && isInsert
        ? target + insertedAbove(target) + 1
        : Math.max(target, 0) + insertedAbove(target);
    scrollToParagraph(index, [...changed, ...opening]).catch((error: unknown) =>
      actions.showErrorNotification("Could not show the paragraph", String(error))
    );
  };

  return (
    <Stack gap={2}>
      <Text size="xs">{input.reason}</Text>
      {input.operations.length > 1 && (
        <Group gap={8} justify="space-between">
          <Text size="xs" c="dimmed">
            {awaitingApproval
              ? `Apply makes ${checkedCount} of ${input.operations.length} changes`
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
                    checked={isChecked(index)}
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
                      {choice.missing?.has(index) && (
                        <Text span inherit c="red" fw={600}>
                          Not in the document.{" "}
                        </Text>
                      )}
                      {choice.failed?.has(index) && (
                        <Text span inherit c="red" fw={600} title={choice.failed.get(index)}>
                          Not applied: {choice.failed.get(index)}{" "}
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
                            component="span"
                            role="button"
                            size={14}
                            variant="subtle"
                            color="gray"
                            onClick={() => locate(change, index)}
                            title="Show in the document"
                            aria-label="Show in the document"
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
                                size="compact-xs"
                                component="span"
                                role="button"
                                variant="subtle"
                                loading={applying === index}
                                disabled={applying !== undefined && applying !== index}
                                onClick={() => applyOne(index)}
                                title="Apply this change now"
                                aria-label="Apply this change now"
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

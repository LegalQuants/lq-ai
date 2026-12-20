import { describe, expect, it } from "vitest";
import type { ChatMessage, ChatRequest } from "@/lib/chat/chatTypes";
import { withChips } from "@/lib/chat/composerChips";
import {
  documentEditsEvents,
  parseProposeDocumentEditsInput,
  toDocumentEditsRequest,
} from "@/lib/chat/documentEditsTurn";

const document = {
  blocks: [
    { id: "a1", text: "Either party may terminate on 30 days' notice." },
    { id: "b2", text: "Fees are due monthly." },
  ],
};

const user = (id: string, content: string): ChatMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", content }],
});

const request = (messages: ChatMessage[], selections = {}): ChatRequest => ({
  domainId: "word-document",
  messages,
  settings: { modelId: "" },
  subject: { domain: null, document, selections },
  items: [],
  tools: [],
});

const REWRITE = { kind: "rewrite" as const, paragraph: "b2", text: "Fees are due quarterly." };
const REPLACE = { kind: "replace" as const, paragraph: "a1", find: "30", replace: "60" };

describe("toDocumentEditsRequest", () => {
  it("sends the selection chip as the request's selection, without its tag", () => {
    const chip = {
      id: "s1",
      label: "¶0 · “30”",
      attributes: { kind: "selection", id: "s1" },
      text: "30",
    };
    const body = toDocumentEditsRequest(
      request([user("u1", withChips("Make this 60.", [chip]))], {
        s1: { kind: "text", paragraph: "a1", find: "30", occurrence: 1 },
      }),
      { skills: ["nda-review"], skillInputs: { "nda-review": { party: "Us" } } }
    );
    expect(body).toEqual({
      instruction: "Make this 60.",
      document,
      selection: { id: "s1", kind: "text", paragraph: "a1", find: "30", occurrence: 1 },
      skills: ["nda-review"],
      skillInputs: { "nda-review": { party: "Us" } },
    });
  });

  it("says so in the instruction when a selection couldn't be pinned", () => {
    const chip = {
      id: "s2",
      label: "Selection",
      attributes: { kind: "selection", id: "s2", status: "unmatched", reason: "A field differs" },
      text: "result",
    };
    const body = toDocumentEditsRequest(
      request([user("u1", withChips("Fix this.", [chip]))], {
        s2: { kind: "unmatched", reason: "A field differs" },
      })
    );
    expect(body.selection).toBeUndefined();
    expect(body.instruction).toBe(
      'Fix this.\n\n(The user selected "result" in Word, but it couldn\'t be matched to the ' +
        "document: A field differs.)"
    );
  });

  it("sends earlier turns with what became of each proposed edit", () => {
    const proposal = { reason: "Tidy.", operations: [REPLACE, REWRITE] };
    const messages: ChatMessage[] = [
      user("u1", "Tidy it."),
      {
        id: "a1",
        role: "assistant",
        parts: [
          { type: "text", content: "Two edits." },
          {
            type: "tool-call",
            id: "t1",
            name: "propose_document_edits",
            input: proposal,
            output: {
              applied: true,
              skipped: [{ operation: 1, reason: "The user left it out." }],
            },
          },
        ],
      },
      user("u2", "Undo the first."),
      {
        id: "a2",
        role: "assistant",
        parts: [
          { type: "text", content: "Reverting." },
          {
            type: "tool-call",
            id: "t2",
            name: "propose_document_edits",
            input: { reason: "Revert.", operations: [REPLACE] },
            output: { applied: false, message: "The user rejected it." },
          },
        ],
      },
      user("u3", "Why?"),
    ] as ChatMessage[];
    expect(toDocumentEditsRequest(request(messages)).history).toEqual([
      { role: "user", text: "Tidy it." },
      {
        role: "assistant",
        text: "Two edits.",
        edits: [
          { operation: REPLACE, outcome: "applied" },
          { operation: REWRITE, outcome: "rejected", reason: "The user left it out." },
        ],
      },
      { role: "user", text: "Undo the first." },
      {
        role: "assistant",
        text: "Reverting.",
        edits: [{ operation: REPLACE, outcome: "rejected", reason: "The user rejected it." }],
      },
    ]);
  });

  it("reports an edit written but missing from the document as failed", () => {
    const messages = [
      user("u1", "Edit."),
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-call",
            id: "t1",
            name: "propose_document_edits",
            input: { reason: "r", operations: [REPLACE] },
            output: { applied: true, missing: [0] },
          },
        ],
      },
      user("u2", "Next."),
    ] as ChatMessage[];
    expect(toDocumentEditsRequest(request(messages)).history?.[1].edits).toEqual([
      { operation: REPLACE, outcome: "failed", reason: "Written, but not in the document." },
    ]);
  });
});

describe("documentEditsEvents", () => {
  it("gives the answer, then the proposal as one tool call", () => {
    expect(
      documentEditsEvents(
        { content: "Done.", proposal: { reason: "r", operations: [REPLACE] }, errors: [] },
        () => "call-1"
      )
    ).toEqual([
      { type: "text", delta: "Done." },
      {
        type: "tool-call",
        id: "call-1",
        name: "propose_document_edits",
        input: { reason: "r", operations: [REPLACE] },
      },
    ]);
  });

  it("gives only the answer when there are no operations", () => {
    expect(
      documentEditsEvents({
        content: "No edits needed.",
        proposal: { reason: "", operations: [] },
        errors: [],
      })
    ).toEqual([{ type: "text", delta: "No edits needed." }]);
  });
});

describe("parseProposeDocumentEditsInput", () => {
  it("refuses a proposal without operations", () => {
    expect(() => parseProposeDocumentEditsInput({ reason: "r", operations: [] })).toThrow(
      "operations must be a list with at least one operation."
    );
  });
});

it("preserves individually applied edits when the rest are rejected or fail", () => {
  for (const message of ["The user rejected it.", "Word read failed"]) {
    const previous = {
      id: "a",
      role: "assistant",
      parts: [
        {
          type: "tool-call",
          id: "one",
          name: "propose_document_edits",
          input: { reason: "Tidy.", operations: [REPLACE, REWRITE] },
          output: { applied: false, message, appliedSeparately: [0] },
        },
      ],
    } as ChatMessage;
    const body = toDocumentEditsRequest(
      request([user("u1", "Tidy"), previous, user("u2", "Next")])
    );
    expect(body.history?.[1]).toMatchObject({
      edits: [
        { outcome: "applied" },
        { outcome: message.includes("rejected") ? "rejected" : "failed" },
      ],
    });
  }
});

it("keeps the most recent 20 exchanges without counting the current instruction", () => {
  const messages = Array.from({ length: 21 }, (_, i) => [
    user("u" + i, "Question " + i),
    {
      id: "a" + i,
      role: "assistant",
      parts: [{ type: "text", content: "Reply " + i }],
    } as ChatMessage,
  ]).flat();
  const body = toDocumentEditsRequest(request([...messages, user("last", "Next")]));
  expect(body.instruction).toBe("Next");
  expect(body.history).toHaveLength(40);
  expect(body.history?.[0].text).toBe("Question 1");
  expect(body.history?.at(-1)?.text).toBe("Reply 20");
});

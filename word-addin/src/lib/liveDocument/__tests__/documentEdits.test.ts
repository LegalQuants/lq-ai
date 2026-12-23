/* eslint-env node */
import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import {
  type DocumentEditsCreate,
  parseDocumentEditsResponse,
  toDocumentEditsSelection,
} from "../documentEdits";
import {
  type DocumentOperationInput,
  resolveOperationRef,
  toDocumentOperation,
} from "../operations";
import { type PinnedSelection, resolveOperationSelection } from "../selection";
import type { LiveDocumentSnapshot } from "../snapshot";

// The same examples the backend's tests validate with its own models
// (api/tests/test_word_addin_document_edits.py).
const EXAMPLES = join(__dirname, "../../../../../tests/fixtures/word_addin_document_edits");
const example = (name: string): unknown => JSON.parse(readFileSync(join(EXAMPLES, name), "utf8"));

describe("the shared document-edits examples", () => {
  const request = example("request.json") as DocumentEditsCreate;
  const snapshot: LiveDocumentSnapshot = {
    paragraphs: request.document.blocks.map((block, index) => ({ ...block, index })),
  };

  it("parses the response the backend validates", () => {
    const response = parseDocumentEditsResponse(example("response.json"));
    expect(response.proposal.operations).toHaveLength(6);
    expect(response.errors).toEqual([
      { operation: 6, message: 'There is no paragraph "zz" in the document.' },
    ]);
  });

  const { id, ...pinned } = request.selection!;
  const selections = new Map<string, PinnedSelection>([[id, pinned as PinnedSelection]]);
  const resolve = (operation: DocumentOperationInput) =>
    toDocumentOperation(
      resolveOperationRef(resolveOperationSelection(operation, selections), snapshot),
      snapshot
    );

  it("rejects conflicting selectors and preserves agreeing targets", () => {
    const cases = example("selectors.json") as {
      agreeing: DocumentOperationInput[];
      conflicting: DocumentOperationInput[];
    };
    expect(cases.agreeing.map(resolve)).toEqual([
      { kind: "replace", paragraph: 1, find: "30", occurrence: 1, replace: "60" },
      { kind: "insertParagraph", after: 1, text: "New" },
    ]);
    for (const operation of cases.conflicting) expect(() => resolve(operation)).toThrow(/conflict/);
  });

  it("resolves every operation in the response against the request's document", () => {
    const { proposal } = parseDocumentEditsResponse(example("response.json"));
    const resolved = proposal.operations.map(resolve);
    expect(resolved).toEqual([
      { kind: "replace", paragraph: 1, find: "30", replace: "60", occurrence: 1 },
      { kind: "replace", paragraph: 1, find: "written ", replace: "prior written ", occurrence: 1 },
      { kind: "rewrite", paragraph: 0, text: "6. Term and Termination" },
      { kind: "insertParagraph", after: -1, text: "Recitals" },
      { kind: "insertParagraph", after: 2, text: "Payable monthly." },
      { kind: "deleteParagraph", paragraph: 3 },
    ]);
  });

  it("sends the request's selection in the form the backend reads", () => {
    expect(toDocumentEditsSelection(id, pinned as PinnedSelection)).toEqual(request.selection);
    expect(toDocumentEditsSelection("s2", { kind: "unmatched", reason: "no" })).toBeUndefined();
  });
});

describe("parseDocumentEditsResponse", () => {
  it("names what is wrong with a malformed body", () => {
    expect(() => parseDocumentEditsResponse([])).toThrow("The response must be an object.");
    expect(() =>
      parseDocumentEditsResponse({ content: "x", proposal: { reason: "r" }, errors: [] })
    ).toThrow("proposal.operations must be a list.");
    expect(() =>
      parseDocumentEditsResponse({
        content: "x",
        proposal: { reason: "r", operations: [{ kind: "merge" }] },
        errors: [],
      })
    ).toThrow(/proposal.operations\[0\].kind/);
    expect(() =>
      parseDocumentEditsResponse({
        content: "x",
        proposal: { reason: "r", operations: [] },
        errors: [{ operation: "1" }],
      })
    ).toThrow(/errors\[0\]/);
  });
});

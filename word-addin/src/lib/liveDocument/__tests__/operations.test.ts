import { describe, expect, it } from "vitest";
import {
  parseDocumentOperationInput,
  resolveOperationRef,
  toDocumentOperation,
} from "../operations";
import type { LiveDocumentSnapshot } from "../snapshot";

const snapshot: LiveDocumentSnapshot = {
  paragraphs: [
    { id: "p0", index: 0, text: "1. Scope", ref: "§1" },
    { id: "p1", index: 1, text: "Six a i", ref: "§1.a.(i)" },
    { id: "p2", index: 2, text: "Plain." },
  ],
};

describe("parseDocumentOperationInput", () => {
  it("reads the flat form and names the field that is wrong", () => {
    expect(parseDocumentOperationInput({ kind: "rewrite", paragraph: "p1", text: "x" })).toEqual({
      kind: "rewrite",
      paragraph: "p1",
      text: "x",
    });
    expect(() => parseDocumentOperationInput({ kind: "merge" })).toThrow(/kind must be one of/);
    expect(() => parseDocumentOperationInput({ kind: "replace", find: 3 })).toThrow(
      "operation.find must be a string."
    );
    expect(() => parseDocumentOperationInput({ kind: "replace", occurrence: 0 })).toThrow(
      /occurrence/
    );
  });
});

describe("toDocumentOperation", () => {
  it("names the field an operation is missing", () => {
    expect(() =>
      toDocumentOperation({ kind: "replace", paragraph: "p0", find: "a" }, snapshot)
    ).toThrow('A replace operation needs "replace".');
    expect(
      toDocumentOperation({ kind: "deleteParagraph", paragraph: "p2", text: "ignored" }, snapshot)
    ).toEqual({ kind: "deleteParagraph", paragraph: 2 });
  });

  it("turns paragraph ids into indexes, and refuses an id it doesn't know", () => {
    expect(
      toDocumentOperation({ kind: "insertParagraph", after: "start", text: "x" }, snapshot)
    ).toMatchObject({ after: -1 });
    expect(
      toDocumentOperation({ kind: "insertParagraph", after: "p1", text: "x" }, snapshot)
    ).toMatchObject({ after: 1 });
    expect(() =>
      toDocumentOperation({ kind: "rewrite", paragraph: "nope", text: "x" }, snapshot)
    ).toThrow(/no paragraph "nope"/);
  });
});

describe("resolveOperationRef", () => {
  it("turns an operation's ref into its paragraph, or the paragraph to insert after", () => {
    expect(
      resolveOperationRef({ kind: "rewrite", ref: "§ 1.A.(i).", text: "x" }, snapshot).paragraph
    ).toBe("p1");
    expect(
      resolveOperationRef({ kind: "insertParagraph", ref: "§1", text: "x" }, snapshot).after
    ).toBe("p0");
    expect(() => resolveOperationRef({ kind: "rewrite", ref: "§9", text: "x" }, snapshot)).toThrow(
      'No paragraph is numbered "§9".'
    );
  });
});

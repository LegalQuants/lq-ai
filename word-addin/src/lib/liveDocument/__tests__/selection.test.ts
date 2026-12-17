import { describe, expect, it } from "vitest";
import type { WordSelection } from "../../docx/docxTypes";
import {
  anchorSelection,
  type PinnedSelection,
  pinSelection,
  resolveOperationSelection,
} from "../selection";
import type { LiveDocumentSnapshot } from "../snapshot";

const snapshot: LiveDocumentSnapshot = {
  paragraphs: [
    { id: "p0", index: 0, text: "The member and the other member." },
    { id: "p1", index: 1, text: "Second paragraph." },
    { id: "p2", index: 2, text: "In a cell.", cell: { table: 0, row: 0, cell: 0 } },
    { id: "p3", index: 3, text: "Same cell.", cell: { table: 0, row: 0, cell: 0 } },
    { id: "p4", index: 4, text: "Next cell.", cell: { table: 0, row: 0, cell: 1 } },
    { id: "p5", index: 5, text: "After the table." },
  ],
};
const selection = (over: Partial<WordSelection>): WordSelection => ({
  text: "",
  first: 0,
  last: 0,
  firstInTable: false,
  lastInTable: false,
  ...over,
});

describe("anchorSelection", () => {
  it("pins text in one paragraph to the occurrence Word found", () => {
    expect(anchorSelection(snapshot, selection({ text: "member", occurrence: 2 }))).toEqual({
      kind: "text",
      paragraph: 0,
      find: "member",
      occurrence: 2,
    });
  });

  it("pins a unique match and falls back to the paragraph for repeated text", () => {
    expect(anchorSelection(snapshot, selection({ text: "The member and" }))).toMatchObject({
      kind: "text",
      occurrence: 1,
    });
    expect(anchorSelection(snapshot, selection({ text: "member" }))).toEqual({
      kind: "paragraphs",
      first: 0,
      last: 0,
    });
  });

  it("uses the paragraph for an empty selection", () => {
    expect(anchorSelection(snapshot, selection({}))).toEqual({
      kind: "paragraphs",
      first: 0,
      last: 0,
    });
  });

  it("refuses missing text even when Word supplied no occurrence", () => {
    const anchor = anchorSelection(snapshot, selection({ text: "field result" }));
    expect(anchor).toMatchObject({ kind: "unmatched" });
  });

  it("refuses text the paragraph as read doesn't have", () => {
    const anchor = anchorSelection(snapshot, selection({ text: "field result", occurrence: 1 }));
    expect(anchor).toMatchObject({ kind: "unmatched" });
  });

  it("refuses when Word and the snapshot disagree about a table", () => {
    const anchor = anchorSelection(
      snapshot,
      selection({
        text: "Second",
        first: 1,
        last: 1,
        firstInTable: true,
        lastInTable: true,
        occurrence: 1,
      })
    );
    expect(anchor).toMatchObject({ kind: "unmatched", reason: expect.stringMatching(/table/) });
  });

  it("takes paragraphs within one cell, and refuses a span across a cell's edge", () => {
    const inCell = { firstInTable: true, lastInTable: true };
    expect(
      anchorSelection(snapshot, selection({ text: "x", first: 2, last: 3, ...inCell }))
    ).toEqual({
      kind: "paragraphs",
      first: 2,
      last: 3,
    });
    expect(
      anchorSelection(snapshot, selection({ text: "x", first: 3, last: 4, ...inCell }))
    ).toMatchObject({
      kind: "unmatched",
    });
    expect(
      anchorSelection(snapshot, selection({ text: "x", first: 1, last: 2, lastInTable: true }))
    ).toMatchObject({
      kind: "unmatched",
    });
  });
});

describe("resolveOperationSelection", () => {
  const selections = new Map<string, PinnedSelection>([
    ["s1", { kind: "text", paragraph: "p0", find: "member", occurrence: 2 }],
    ["s2", { kind: "paragraphs", first: "p2", last: "p3" }],
    ["s3", { kind: "paragraphs", first: "p1", last: "p1" }],
    ["s4", { kind: "unmatched", reason: "no" }],
  ]);

  it("pins an anchor to the ids of its paragraphs", () => {
    expect(
      pinSelection({ kind: "text", paragraph: 0, find: "member", occurrence: 2 }, snapshot)
    ).toEqual(selections.get("s1"));
    expect(pinSelection({ kind: "paragraphs", first: 2, last: 3 }, snapshot)).toEqual(
      selections.get("s2")
    );
  });

  it("turns a selection into the paragraph, find and occurrence of a replace", () => {
    expect(
      resolveOperationSelection({ kind: "replace", selection: "s1", replace: "part" }, selections)
    ).toMatchObject({ paragraph: "p0", find: "member", occurrence: 2, replace: "part" });
    expect(
      resolveOperationSelection({ kind: "rewrite", selection: "s3", text: "x" }, selections)
    ).toMatchObject({ paragraph: "p1" });
  });

  it("explains a selection it can't use", () => {
    expect(() =>
      resolveOperationSelection({ kind: "replace", selection: "s2", replace: "x" }, selections)
    ).toThrow(/covers paragraphs p2 to p3/);
    expect(() =>
      resolveOperationSelection({ kind: "rewrite", selection: "s4", text: "x" }, selections)
    ).toThrow(/can't be used/);
    expect(() =>
      resolveOperationSelection({ kind: "rewrite", selection: "s9", text: "x" }, selections)
    ).toThrow(/can't be used/);
  });
});

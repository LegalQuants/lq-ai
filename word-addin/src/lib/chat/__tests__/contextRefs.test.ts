import { describe, expect, it } from "vitest";
import type { ContextItem } from "@/lib/chat/chatTypes";
import { toContextRefs } from "@/lib/chat/contextRefs";

const item = (over: Partial<ContextItem> & { id: string }): ContextItem => ({
  kind: "reference",
  label: over.id,
  ...over,
});

describe("toContextRefs", () => {
  it("sends only an id and a kind for an item the server holds", () => {
    expect(
      toContextRefs([item({ id: "oa", kind: "officeAction", tokens: 900 })], new Set())
    ).toEqual([{ id: "oa", kind: "officeAction" }]);
  });

  it("sends the label and text of an item the browser holds", () => {
    const file = item({ id: "f1", kind: "upload", label: "Claims.docx", text: "1. A system." });
    expect(toContextRefs([file], new Set())).toEqual([
      { id: "f1", kind: "upload", label: "Claims.docx", text: "1. A system." },
    ]);
  });

  it("leaves out an item the user excluded", () => {
    const items = [item({ id: "a", text: "A" }), item({ id: "b", text: "B" })];
    expect(toContextRefs(items, new Set(["a"])).map((ref) => ref.id)).toEqual(["b"]);
  });

  it("leaves out an item that is still processing or failed", () => {
    const items = [
      item({ id: "a", text: "A", status: "processing" }),
      item({ id: "b", text: "B", status: "error" }),
      item({ id: "c", text: "C", status: "ready" }),
      item({ id: "d", text: "D" }),
    ];
    expect(toContextRefs(items, new Set()).map((ref) => ref.id)).toEqual(["c", "d"]);
  });

  it("sends a file with no readable text as an id only, so the server ignores it", () => {
    expect(toContextRefs([item({ id: "pic", kind: "upload", label: "a.jpg" })], new Set())).toEqual(
      [{ id: "pic", kind: "upload" }]
    );
  });

  it("keeps an empty text, which is still text the client holds", () => {
    expect(toContextRefs([item({ id: "e", text: "" })], new Set())[0]).toHaveProperty("text", "");
  });
});

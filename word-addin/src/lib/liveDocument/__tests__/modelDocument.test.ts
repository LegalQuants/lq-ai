import { describe, expect, it } from "vitest";
import { assignParagraphIds, toModelDocument, type ModelDocument } from "../modelDocument";

const withIds = (previous: ModelDocument | null, texts: string[]): ModelDocument => {
  const ids = assignParagraphIds(previous?.blocks ?? [], texts);
  return { blocks: texts.map((text, index) => ({ id: ids[index], text })) };
};

describe("assignParagraphIds", () => {
  it("keeps the ids of paragraphs that stay, through inserts and deletes around them", () => {
    const v1 = withIds(null, ["A", "B", "C", "D"]);
    const v2 = withIds(v1, ["New", "A", "C", "D", "Also new"]);
    expect(v2.blocks.map((block) => block.id)).toEqual([
      expect.any(String),
      v1.blocks[0].id,
      v1.blocks[2].id,
      v1.blocks[3].id,
      expect.any(String),
    ]);
  });

  it("keeps the id of a paragraph that moved", () => {
    const v1 = withIds(null, ["A", "B", "C"]);
    const v2 = withIds(v1, ["C", "A", "B"]);
    expect(v2.blocks.map((block) => block.id).sort()).toEqual(
      v1.blocks.map((block) => block.id).sort()
    );
  });

  it("gives repeated text its own ids, and never reuses an old id for other text", () => {
    const v1 = withIds(null, ["", "", "x"]);
    const ids = v1.blocks.map((block) => block.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids[1]).toBe(`${ids[0]}.2`);
    const v2 = withIds(v1, ["y"]);
    expect(ids).not.toContain(v2.blocks[0].id);
  });
});

describe("toModelDocument", () => {
  it("names comment paragraphs by id and drops paragraph indexes", () => {
    const document = toModelDocument({
      paragraphs: [
        { id: "a", index: 0, text: "First" },
        { id: "b", index: 1, text: "Cell", cell: { table: 0, row: 1, cell: 2 } },
      ],
      comments: [{ id: "1", paragraph: 0, lastParagraph: 1, text: "Check" }],
    });
    expect(document).toEqual({
      blocks: [
        { id: "a", text: "First" },
        { id: "b", text: "Cell", cell: { table: 0, row: 1, cell: 2 } },
      ],
      comments: [{ id: "1", paragraph: "a", lastParagraph: "b", text: "Check" }],
    });
  });
});

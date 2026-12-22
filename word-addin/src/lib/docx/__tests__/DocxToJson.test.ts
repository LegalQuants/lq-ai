import { describe, expect, it } from "vitest";
import { documentToBlocksFXP, documentToJsonFXP } from "../DocxToJson";
import type { JxmlParagraph } from "../docxTypes";

/* ---------------------------------------------------------------- helpers */

const doc = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
  `xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">` +
  `<w:body>${body}</w:body></w:document>`;

const para = (text: string, pPr = "") =>
  `<w:p>${pPr}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

const numPr = (numId: number, ilvl = 0) =>
  `<w:pPr><w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr></w:pPr>`;

/** Minimal numbering.xml with one abstractNum whose levels use the given lvlText. */
const numberingXml = (opts: {
  levels: Array<{ ilvl: number; lvlText: string; numFmt?: string; start?: number }>;
  nums: Array<{ numId: number; startOverride?: { ilvl: number; val: number } }>;
}) => {
  const lvls = opts.levels
    .map(
      (l) =>
        `<w:lvl w:ilvl="${l.ilvl}">` +
        `<w:start w:val="${l.start ?? 1}"/>` +
        `<w:numFmt w:val="${l.numFmt ?? "decimal"}"/>` +
        `<w:lvlText w:val="${l.lvlText}"/>` +
        `</w:lvl>`
    )
    .join("");
  const nums = opts.nums
    .map(
      (n) =>
        `<w:num w:numId="${n.numId}"><w:abstractNumId w:val="0"/>` +
        (n.startOverride
          ? `<w:lvlOverride w:ilvl="${n.startOverride.ilvl}">` +
            `<w:startOverride w:val="${n.startOverride.val}"/></w:lvlOverride>`
          : "") +
        `</w:num>`
    )
    .join("");
  return (
    `<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:abstractNum w:abstractNumId="0">${lvls}</w:abstractNum>${nums}</w:numbering>`
  );
};

const labels = (paragraphs: JxmlParagraph[]) => paragraphs.map((p) => p.formatting.numbering);

/* ------------------------------------------------- #1/#2 nesting & slicing */

describe("paragraph slicing", () => {
  it("keeps a paragraph containing a text box intact instead of truncating it", () => {
    // A text box nests <w:p> inside <w:p>. A non-greedy regex stops at the inner
    // </w:p>, losing "after" and emitting a phantom paragraph for the remainder.
    const textBox =
      `<w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml"><v:textbox><w:txbxContent>` +
      `<w:p><w:r><w:t>boxed</w:t></w:r></w:p>` +
      `</w:txbxContent></v:textbox></v:shape></w:pict></w:r>`;
    const xml = doc(
      `<w:p><w:r><w:t xml:space="preserve">before </w:t></w:r>${textBox}` +
        `<w:r><w:t xml:space="preserve"> after</w:t></w:r></w:p>` +
        para("second")
    );

    const paragraphs = documentToJsonFXP(xml);

    // Two paragraphs, not three: the nested <w:p> is absorbed rather than ending
    // the outer slice early and leaving a phantom paragraph behind.
    expect(paragraphs).toHaveLength(2);
    // Text after the text box is no longer lost.
    expect(paragraphs[0].text).toBe("before  after");
    expect(paragraphs[1].text).toBe("second");
    // The text box itself stays opaque inside the run — kept verbatim for
    // round-trip, deliberately not spliced into the paragraph's text.
    expect(paragraphs[0].xml).toContain("boxed");
  });

  it("does not split a self-closing empty paragraph", () => {
    const paragraphs = documentToJsonFXP(doc(`${para("one")}<w:p/>${para("two")}`));
    expect(paragraphs.map((p) => p.text)).toEqual(["one", "", "two"]);
  });
});

describe("block slicing", () => {
  it("treats a nested table as part of its parent table, not a sibling block", () => {
    const innerTable = `<w:tbl><w:tr><w:tc><w:p><w:r><w:t>inner</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`;
    const outerTable =
      `<w:tbl><w:tr>` +
      `<w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>outer</w:t></w:r></w:p>${innerTable}</w:tc>` +
      `</w:tr></w:tbl>`;

    const blocks = documentToBlocksFXP(doc(`${outerTable}${para("trailing")}`));

    expect(blocks.map((b) => b.blockType)).toEqual(["table", "paragraph"]);
    const table = blocks[0];
    if (table.blockType !== "table") throw new Error("expected a table");
    // The inner table's row must not be promoted to an outer row, otherwise the
    // sliced row/cell XML stops lining up with the parsed cell property nodes.
    expect(table.rows).toHaveLength(1);
    expect(table.rows[0].cells).toHaveLength(1);
    expect(table.rows[0].cells[0].gridSpan).toBe(2);
  });
});

/* --------------------------------------------------------- #3/#4 numbering */

describe("list numbering", () => {
  it("renders each placeholder of a multi-level lvlText from its own counter", () => {
    const numbering = numberingXml({
      levels: [
        { ilvl: 0, lvlText: "%1." },
        { ilvl: 1, lvlText: "%1.%2." },
        { ilvl: 2, lvlText: "%1.%2.%3." },
      ],
      nums: [{ numId: 1 }],
    });
    const xml = doc(
      [
        para("a", numPr(1, 0)), // 1.
        para("b", numPr(1, 1)), // 1.1.
        para("c", numPr(1, 1)), // 1.2.
        para("d", numPr(1, 2)), // 1.2.1.
        para("e", numPr(1, 0)), // 2.
        para("f", numPr(1, 1)), // 2.1.  (deeper levels restarted)
      ].join("")
    );

    expect(labels(documentToJsonFXP(xml, numbering))).toEqual([
      "1.",
      "1.1.",
      "1.2.",
      "1.2.1.",
      "2.",
      "2.1.",
    ]);
  });

  it("applies startOverride once and then keeps incrementing", () => {
    const numbering = numberingXml({
      levels: [{ ilvl: 0, lvlText: "%1." }],
      nums: [{ numId: 7, startOverride: { ilvl: 0, val: 5 } }],
    });
    const xml = doc([para("a", numPr(7)), para("b", numPr(7)), para("c", numPr(7))].join(""));

    expect(labels(documentToJsonFXP(xml, numbering))).toEqual(["5.", "6.", "7."]);
  });

  it("honours per-level numFmt in a mixed template", () => {
    const numbering = numberingXml({
      levels: [
        { ilvl: 0, lvlText: "%1." },
        { ilvl: 1, lvlText: "%1.%2)", numFmt: "lowerLetter" },
      ],
      nums: [{ numId: 1 }],
    });
    const xml = doc(
      [para("a", numPr(1, 0)), para("b", numPr(1, 1)), para("c", numPr(1, 1))].join("")
    );

    expect(labels(documentToJsonFXP(xml, numbering))).toEqual(["1.", "1.a)", "1.b)"]);
  });

  it("passes bullet lvlText through unchanged", () => {
    const numbering = numberingXml({
      levels: [{ ilvl: 0, lvlText: "•", numFmt: "bullet" }],
      nums: [{ numId: 1 }],
    });
    const xml = doc([para("a", numPr(1)), para("b", numPr(1))].join(""));

    expect(labels(documentToJsonFXP(xml, numbering))).toEqual(["•", "•"]);
  });
});

import { describe, expect, it } from "vitest";
import { asIsoTimestamp } from "../docxTypes";
import { documentToJsonFXP, parseDocumentXmlToDocument } from "../DocxToJson";
import {
  applyParagraphEdits,
  createRevisionIds,
  deleteParagraphXml,
  diffTextEdits,
  findTextEdits,
  spliceParagraphs,
  type TrackedRevision,
} from "../docxTrackedEdits";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const document = (body: string) =>
  `<w:document xmlns:w="${W}"><w:body>${body}</w:body></w:document>`;
const read = (paragraphXml: string, options = {}) =>
  documentToJsonFXP(document(paragraphXml), undefined, undefined, {
    includeRawXml: true,
    ...options,
  })[0];
const revision = (author = "Me"): TrackedRevision => ({
  author,
  date: asIsoTimestamp("2026-10-30T00:00:00Z"),
  ids: { next: 100 },
});
const ins = (author: string, id: number) =>
  `w:id="${id}" w:author="${author}" w:date="2026-10-30T00:00:00Z"`;
const reviewText = (xml: string) => read(xml);

describe("diffTextEdits", () => {
  it("keeps leading and trailing whitespace exact", () => {
    expect(diffTextEdits(" keep this ", " keep that ")).toEqual([
      { start: 6, end: 10, insert: "that" },
    ]);
  });

  it("joins changes separated only by whitespace", () => {
    expect(diffTextEdits("the red car.", "the blue truck.")).toEqual([
      { start: 4, end: 11, insert: "blue truck" },
    ]);
  });

  it("keeps a placeholder separate from the word beside it", () => {
    expect(diffTextEdits("see<jxon:field> now", "saw<jxon:field> now")).toEqual([
      { start: 0, end: 3, insert: "saw" },
    ]);
  });
});

describe("findTextEdits", () => {
  it("expands regex references and marks only the words that change", () => {
    expect(findTextEdits("an embodiment of claim 3", /claim (\d)/g, "claim $1, 4")).toEqual([
      { start: 24, end: 24, insert: ", 4" },
    ]);
  });

  it("replaces a string search literally", () => {
    expect(findTextEdits("cost x", "x", "$&")).toEqual([{ start: 5, end: 6, insert: "$&" }]);
  });
});

describe("applyParagraphEdits", () => {
  it("tracks a replacement and keeps the run's formatting on both sides", () => {
    const paragraph = read(
      '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">keep this </w:t></w:r></w:p>'
    );
    const xml = applyParagraphEdits(
      paragraph,
      diffTextEdits(paragraph.text, "keep that "),
      revision()
    );
    expect(xml).toBe(
      '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">keep </w:t></w:r>' +
        `<w:del ${ins("Me", 100)}><w:r><w:rPr><w:b/></w:rPr><w:delText xml:space="preserve">this</w:delText></w:r></w:del>` +
        `<w:ins ${ins("Me", 101)}><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">that</w:t></w:r></w:ins>` +
        '<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve"> </w:t></w:r></w:p>'
    );
    expect(reviewText(xml).text).toBe("keep that ");
  });

  it("edits the addressed run, not an identical run inside an earlier insertion", () => {
    const earlier = `<w:ins ${ins("X", 1)}><w:r><w:t>foo</w:t></w:r></w:ins>`;
    const paragraph = read(`<w:p>${earlier}<w:r><w:t>foo</w:t></w:r></w:p>`);
    const xml = applyParagraphEdits(paragraph, [{ start: 3, end: 6, insert: "bar" }], revision());
    expect(xml.startsWith(`<w:p>${earlier}`)).toBe(true);
    expect(reviewText(xml).text).toBe("foobar");
  });

  it("edits across a run split in the middle of a word", () => {
    const paragraph = read("<w:p><w:r><w:t>pat</w:t></w:r><w:r><w:t>ent claim</w:t></w:r></w:p>");
    const xml = applyParagraphEdits(
      paragraph,
      diffTextEdits(paragraph.text, "patented claim"),
      revision()
    );
    expect(reviewText(xml).text).toBe("patented claim");
    expect(xml).toContain('<w:delText xml:space="preserve">pat</w:delText>');
    expect(xml).toContain('<w:delText xml:space="preserve">ent</w:delText>');
  });

  it("edits after a run that starts with a space", () => {
    const paragraph = read(
      '<w:p><w:r><w:t>a</w:t></w:r><w:r><w:t xml:space="preserve"> b</w:t></w:r></w:p>'
    );
    const xml = applyParagraphEdits(paragraph, diffTextEdits(paragraph.text, "a c"), revision());
    expect(reviewText(xml).text).toBe("a c");
  });

  it("keeps tabs and breaks as elements, and writes inserted ones as elements", () => {
    const paragraph = read(
      '<w:p><w:r><w:t>a</w:t><w:tab/><w:t>old</w:t><w:br w:type="page"/><w:t>b</w:t></w:r></w:p>'
    );
    const xml = applyParagraphEdits(
      paragraph,
      findTextEdits(paragraph.text, "old", "new\tone"),
      revision()
    );
    expect(xml).toContain("<w:tab/>");
    expect(xml).toContain('<w:br w:type="page"/>');
    expect(xml).toContain(
      '<w:t xml:space="preserve">new</w:t><w:tab/><w:t xml:space="preserve">one</w:t>'
    );
    expect(xml).not.toMatch(/<w:t[^>]*>[^<]*[\t\n]/);
    expect(reviewText(xml).text).toBe("a\tnew\tone\nb");
  });

  it("leaves another author's revisions untouched", () => {
    const deletion = `<w:del ${ins("Other", 1)}><w:r><w:delText xml:space="preserve">gone </w:delText></w:r></w:del>`;
    const paragraph = read(`<w:p>${deletion}<w:r><w:t>keep this</w:t></w:r></w:p>`);
    const xml = applyParagraphEdits(
      paragraph,
      findTextEdits(paragraph.text, "this", "that"),
      revision()
    );
    expect(xml.startsWith(`<w:p>${deletion}`)).toBe(true);
  });

  it("nests a deletion in another author's insertion and splits it for an insertion", () => {
    const paragraph = read(
      `<w:p><w:ins ${ins("Other", 1)}><w:r><w:t>one two</w:t></w:r></w:ins></w:p>`
    );
    const xml = applyParagraphEdits(
      paragraph,
      findTextEdits(paragraph.text, "two", "three"),
      revision()
    );
    expect(xml).toBe(
      `<w:p><w:ins ${ins("Other", 1)}><w:r><w:t xml:space="preserve">one </w:t></w:r>` +
        `<w:del ${ins("Me", 100)}><w:r><w:delText xml:space="preserve">two</w:delText></w:r></w:del>` +
        `</w:ins><w:ins ${ins("Me", 101)}><w:r><w:t xml:space="preserve">three</w:t></w:r></w:ins>` +
        `<w:ins ${ins("Other", 102)}></w:ins></w:p>`
    );
    expect(reviewText(xml).text).toBe("one three");
  });

  it("changes its own insertion in place, without new revisions", () => {
    const paragraph = read(
      `<w:p><w:ins ${ins("Me", 1)}><w:r><w:t>one two</w:t></w:r></w:ins></w:p>`
    );
    const xml = applyParagraphEdits(
      paragraph,
      findTextEdits(paragraph.text, "two", "three"),
      revision()
    );
    expect(xml).not.toContain("<w:del ");
    expect(xml.match(/<w:ins /g)).toHaveLength(1);
    expect(reviewText(xml).text).toBe("one three");
  });

  it("keeps entities, and refuses to split an emoji", () => {
    const paragraph = read("<w:p><w:r><w:t>A &amp; B 😀</w:t></w:r></w:p>");
    const xml = applyParagraphEdits(paragraph, findTextEdits(paragraph.text, "B", "C"), revision());
    expect(xml).toContain("A &amp; ");
    expect(reviewText(xml).text).toBe("A & C 😀");
    const emoji = paragraph.text.indexOf("😀");
    expect(() =>
      applyParagraphEdits(
        paragraph,
        [{ start: emoji + 1, end: emoji + 1, insert: "x" }],
        revision()
      )
    ).toThrow(/splits a character/);
  });

  it("keeps a hyperlink wrapper and a comment range around an edit", () => {
    const paragraph = read(
      '<w:p><w:commentRangeStart w:id="0"/><w:hyperlink w:anchor="x"><w:r><w:t>see here</w:t></w:r></w:hyperlink>' +
        '<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p>'
    );
    const xml = applyParagraphEdits(
      paragraph,
      findTextEdits(paragraph.text, "here", "there"),
      revision()
    );
    expect(xml).toMatch(
      /^<w:p><w:commentRangeStart w:id="0"\/><w:hyperlink w:anchor="x">.*<\/w:hyperlink><w:commentRangeEnd w:id="0"\/>/
    );
    const reread = parseDocumentXmlToDocument(
      { documentXml: document(xml) },
      { includeComments: true }
    );
    expect(reread.paragraphs[0].commentMarkers?.map((marker) => marker.offset)).toEqual([0, 9, 9]);
  });

  it("protects a simple REF field and edits the identical text after it", () => {
    const field =
      '<w:fldSimple w:instr=" REF clause ">' +
      "<w:r><w:t>1</w:t></w:r><w:r><w:t>2</w:t></w:r></w:fldSimple>";
    const xml = "<w:p><w:r><w:t>See </w:t></w:r>" + field + "<w:r><w:t>12</w:t></w:r></w:p>";
    const paragraph = read(xml);
    expect(paragraph.text).toBe("See <jxon:field>12");
    expect(read(xml, { includeRawXml: false }).text).toBe(paragraph.text);
    expect(paragraph.runs[1].type).toBe("field");
    expect(paragraph.runs[1].rawXml).toBe(field);
    const source = paragraph.runs[1].source;
    expect(document(xml).slice(source?.start, source?.end)).toBe(field);
    const edits = findTextEdits(paragraph.text, "12", "15");
    expect(edits).toHaveLength(1);
    for (const mode of [revision(), null]) {
      const updated = applyParagraphEdits(paragraph, edits, mode);
      expect(updated).toContain(field);
      expect(read(updated).text).toBe("See <jxon:field>15");
      expect(() =>
        applyParagraphEdits(paragraph, diffTextEdits(paragraph.text, "See 1512"), mode)
      ).toThrow(/remove a field/);
      expect(() => deleteParagraphXml(paragraph, mode)).toThrow(/remove a field/);
    }
  });

  it("keeps a simple field intact when inserting at its boundary", () => {
    const field = '<w:fldSimple w:instr=" PAGE "/>';
    const paragraph = read(`<w:p>${field}</w:p>`);
    expect(paragraph.text).toBe("<jxon:field>");
    const end = paragraph.text.length;
    const updated = applyParagraphEdits(paragraph, [{ start: end, end, insert: "." }], null);
    expect(updated).toContain(`${field}<w:r>`);
    expect(read(updated).text).toBe("<jxon:field>.");
  });

  it("respects tracked revisions around a simple field", () => {
    const field = '<w:fldSimple w:instr=" REF x "><w:r><w:t>12</w:t></w:r></w:fldSimple>';
    const xml = `<w:p><w:del>${field}</w:del><w:ins>${field}</w:ins></w:p>`;
    const paragraph = read(xml);
    expect(paragraph.text).toBe("<jxon:field>");
    expect(paragraph.runs.map((run) => run.revision)).toEqual(["deletion", "insertion"]);
  });

  it("refuses to remove a field and inserts beside one", () => {
    const paragraph = read(
      '<w:p><w:r><w:t>See </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
        '<w:r><w:instrText>REF x</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>'
    );
    expect(paragraph.text).toBe("See <jxon:field>");
    expect(() =>
      applyParagraphEdits(paragraph, diffTextEdits(paragraph.text, "See "), revision())
    ).toThrow(/remove a field/);
    const xml = applyParagraphEdits(
      paragraph,
      [{ start: 16, end: 16, insert: " above" }],
      revision()
    );
    expect(
      xml.endsWith(
        `<w:ins ${ins("Me", 100)}><w:r><w:t xml:space="preserve"> above</w:t></w:r></w:ins></w:p>`
      )
    ).toBe(true);
  });

  it("writes into an empty paragraph, including <w:p/>", () => {
    for (const empty of ['<w:p><w:pPr><w:jc w:val="center"/></w:pPr></w:p>', "<w:p/>"]) {
      const xml = applyParagraphEdits(
        read(empty),
        [{ start: 0, end: 0, insert: "New" }],
        revision()
      );
      expect(reviewText(xml).text).toBe("New");
    }
  });

  it("makes plain edits with no revision", () => {
    const paragraph = read("<w:p><w:r><w:t>1. A device</w:t></w:r></w:p>");
    const xml = applyParagraphEdits(paragraph, findTextEdits(paragraph.text, "1.", "2."), null);
    expect(xml).toBe(
      '<w:p><w:r><w:t xml:space="preserve">2</w:t></w:r><w:r><w:t xml:space="preserve">. A device</w:t></w:r></w:p>'
    );
  });

  it("refuses a run it cannot rewrite exactly", () => {
    const paragraph = read('<w:p><w:r><w:t>text</w:t><w:footnoteReference w:id="1"/></w:r></w:p>');
    expect(() =>
      applyParagraphEdits(paragraph, [{ start: 0, end: 4, insert: "x" }], revision())
    ).toThrow(/footnoteReference/);
  });
});

describe("splicing", () => {
  it("numbers revisions above existing ids and splices by position", () => {
    const xml = document(
      '<w:p><w:bookmarkStart w:id="7" w:name="a"/><w:r><w:t>same</w:t></w:r></w:p><w:p><w:r><w:t>same</w:t></w:r></w:p>'
    );
    const paragraphs = documentToJsonFXP(xml, undefined, undefined, { includeRawXml: true });
    const ids = createRevisionIds(xml);
    expect(ids.next).toBe(8);
    const second = paragraphs[1];
    const edited = applyParagraphEdits(second, findTextEdits(second.text, "same", "new"), {
      ...revision(),
      ids,
    });
    const spliced = spliceParagraphs(xml, [{ paragraph: second, xml: edited }]);
    const reread = documentToJsonFXP(spliced);
    expect(reread.map((paragraph) => paragraph.text)).toEqual(["same", "new"]);
    expect(spliced).toContain('w:id="8"');
    expect(() => spliceParagraphs(spliced, [{ paragraph: second, xml: edited }])).toThrow(
      /changed/
    );
  });
});

describe("reader", () => {
  it("starts a field's source at its begin run", () => {
    const paragraph = read(
      '<w:p><w:r><w:t>x</w:t></w:r><w:bookmarkStart w:id="0" w:name="b"/><w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
        '<w:r><w:instrText>REF b</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>'
    );
    expect(
      paragraph.runs.find((run) => run.type === "field")?.rawXml?.startsWith("<w:r><w:fldChar")
    ).toBe(true);
  });
});

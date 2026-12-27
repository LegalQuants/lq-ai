import { describe, expect, it } from "vitest";
import {
  documentToJsonFXP,
  paragraphTextV2,
  parseDocumentXmlToDocument,
  parseFlatOpcParts,
  parseFlatOpcToDocument,
} from "../DocxToJson";
import type { DocxXmlParts } from "../docxTypes";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const W14 = "http://schemas.microsoft.com/office/word/2010/wordml";
const W15 = "http://schemas.microsoft.com/office/word/2012/wordml";
const M = "http://schemas.openxmlformats.org/officeDocument/2006/math";
const run = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`;
const p = (text: string) => `<w:p>${run(text)}</w:p>`;
const document = (body: string) =>
  `<w:document xmlns:w="${W}" xmlns:w14="${W14}" xmlns:m="${M}"><w:body>${body}</w:body></w:document>`;
const reference = (id = "0") => `<w:r><w:commentReference w:id="${id}"/></w:r>`;
const comment = (id: string, body: string) =>
  `<w:comment w:id="${id}" w:author="Reviewer" w:date="2026-10-29T12:00:00Z">${body}</w:comment>`;
const comments = (body: string) =>
  `<w:comments xmlns:w="${W}" xmlns:w14="${W14}" xmlns:m="${M}">${body}</w:comments>`;
const source = (): DocxXmlParts => ({
  documentXml: document(
    `<w:p>${run("A ")}<w:commentRangeStart w:id="0"/>${run("sen")}${run("sor")}<w:commentRangeEnd w:id="0"/>${reference()}${run(" 12.")}</w:p>`
  ),
  commentsXml: comments(
    comment(
      "0",
      `<w:p w14:paraId="AAAA">${run("Please use controller.")}</w:p><w:p w14:paraId="BBBB">${run("Keep reference 12.")}</w:p>`
    ) + comment("1", `<w:p w14:paraId="CCCC">${run("Agreed.")}</w:p>`)
  ),
  commentsExtendedXml: `<w15:commentsEx xmlns:w15="${W15}"><w15:commentEx w15:paraId="BBBB" w15:done="1"/><w15:commentEx w15:paraId="CCCC" w15:paraIdParent="BBBB"/></w15:commentsEx>`,
});
const packageXml = (parts: DocxXmlParts, prefix = "pkg") =>
  `<${prefix}:package xmlns:${prefix}="http://schemas.microsoft.com/office/2006/xmlPackage">${Object.entries(
    {
      "word/document.xml": parts.documentXml,
      "word/comments.xml": parts.commentsXml,
      "word/commentsExtended.xml": parts.commentsExtendedXml,
    }
  )
    .filter(([, xml]) => xml)
    .map(
      ([name, xml]) =>
        `<${prefix}:part ${prefix}:name="/${name}"><${prefix}:xmlData>\r\n${xml}\r\n</${prefix}:xmlData></${prefix}:part>`
    )
    .join("")}</${prefix}:package>`;

describe("exact current text", () => {
  it("preserves whitespace and the order of text, tabs, breaks and empty text elements", () => {
    const xml = document(
      '<w:p><w:r><w:t>  A  </w:t><w:tab/><w:t/><w:t>B</w:t><w:br/><w:t>C</w:t><w:cr/><w:t xml:space="default"> D  </w:t></w:r></w:p>'
    );
    const paragraph = documentToJsonFXP(xml)[0];
    expect(paragraph.text).toBe("  A  \tB\nC\n D  ");
    expect(paragraph.runs[0].text).toBe(paragraph.text);
  });

  it("does not repair numbers or strip literal placeholder-like text", () => {
    const paragraph = documentToJsonFXP(document(p(" claims 1 2 [[abc]]  ")))[0];
    expect(paragraph.text).toBe(" claims 1 2 [[abc]]  ");
  });

  it("keeps deleted equations for review without counting their placeholder", () => {
    const equation = "<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>";
    const xml = document(`<w:p>${run("A")}<w:del w:id="4">${equation}</w:del>${run("B")}</w:p>`);
    const result = parseDocumentXmlToDocument(
      { documentXml: xml },
      { includeMathML: true, includeRawXml: true }
    );
    const paragraph = result.paragraphs[0];
    expect(paragraph.text).toBe("AB");
    expect(paragraph.runs.map((run) => run.offset)).toEqual([0, 1, 1]);
    expect(paragraph.runs[1]).toMatchObject({ type: "math", revision: "deletion" });
    const location = paragraph.runs[1].source;
    expect(location && xml.slice(location.start, location.end)).toBe(equation);
    expect(paragraphTextV2(paragraph.runs, { includeDeletions: true })).toBe("A<jxon:equation>B");
  });

  it("counts insertions and excludes deletions from every current-text offset", () => {
    const xml = document(
      `<w:p>${run("A ")}<w:del w:id="2"><w:r><w:delText>old </w:delText></w:r></w:del><w:ins w:id="3"><w:commentRangeStart w:id="0"/>${run("new")}<w:commentRangeEnd w:id="0"/></w:ins>${reference()}${run(" 😀")}</w:p>`
    );
    const result = parseDocumentXmlToDocument(
      { documentXml: xml, commentsXml: comments(comment("0", p("Review this"))) },
      { includeComments: true, includeRawXml: true }
    );
    const paragraph = result.paragraphs[0];
    expect(paragraph.text).toBe("A new 😀");
    expect(paragraph.runs.map((run) => [run.type, run.offset])).toEqual([
      ["run", 0],
      ["deletion", 2],
      ["insertion", 2],
      ["run", 5],
    ]);
    expect(paragraphTextV2(paragraph.runs, { includeDeletions: true })).toBe("A old new 😀");
    expect(result.comments[0].anchor).toEqual({
      start: { paragraphId: "p:0", offset: 2 },
      end: { paragraphId: "p:0", offset: 5 },
      text: "new",
      kind: "range",
    });
    expect(paragraph.runs.every((run) => run.id)).toBe(true);
  });
});

describe("document-level comments", () => {
  it("keeps a fixed document shape and does not parse comments unless requested", () => {
    const parts = source();
    const result = parseDocumentXmlToDocument({ ...parts, commentsXml: "invalid XML" });
    expect(result.comments).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.paragraphs[0].commentMarkers).toBeUndefined();
    expect(result.blocks[0]).toBe(result.paragraphs[0]);
  });

  it("joins bodies to exact anchors and reads replies and resolved metadata", () => {
    const result = parseDocumentXmlToDocument(source(), {
      includeComments: true,
      includeRawXml: true,
    });
    expect(result.comments[0]).toMatchObject({
      id: "0",
      text: "Please use controller.\nKeep reference 12.",
      author: "Reviewer",
      date: "2026-10-29T12:00:00Z",
      resolved: true,
      bodyMissing: false,
      anchor: {
        text: "sensor",
        start: { paragraphId: "p:0", offset: 2 },
        end: { paragraphId: "p:0", offset: 8 },
      },
    });
    expect(result.comments[1]).toMatchObject({
      id: "1",
      text: "Agreed.",
      parentId: "0",
      resolved: false,
    });
    expect(result.comments[1].anchor).toBeUndefined();
    expect(result.comments[0].body[0].blockType).toBe("paragraph");
    expect(result.comments[0].body[0]).toMatchObject({ id: "comment:0:p:0" });
    expect(result.warnings).toEqual([]);
  });

  it("anchors comments across table cells without losing table structure", () => {
    const xml = document(
      `<w:p><w:commentRangeStart w:id="0"/>${run("one")}</w:p><w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>${p("two")}</w:tc><w:tc><w:p>${run("three")}<w:commentRangeEnd w:id="0"/>${reference()}</w:p></w:tc></w:tr></w:tbl>`
    );
    const result = parseDocumentXmlToDocument(
      { documentXml: xml, commentsXml: comments(comment("0", p("Review the table."))) },
      { includeComments: true }
    );
    expect(result.comments[0].anchor).toMatchObject({
      text: "one\ntwo\nthree",
      start: { paragraphId: "p:0", offset: 0 },
      end: { paragraphId: "p:2", offset: 5 },
    });
    const table = result.blocks[1];
    if (table.blockType !== "table") throw new Error("Expected a table");
    expect(table.rows[0].cells).toHaveLength(2);
    expect(table.rows[0].cells[0].gridSpan).toBe(2);
    expect(table.rows[0].cells[1].paragraphs[0]).toBe(result.paragraphs[2]);
  });

  it("represents overlapping comments and reference-only point anchors", () => {
    const xml = document(
      `<w:p><w:commentRangeStart w:id="0"/>${run("one ")}<w:commentRangeStart w:id="1"/>${run("two")}<w:commentRangeEnd w:id="0"/>${reference()}${run(" three")}<w:commentRangeEnd w:id="1"/>${reference("1")}${reference("2")}</w:p>`
    );
    const result = parseDocumentXmlToDocument({ documentXml: xml }, { includeComments: true });
    expect(result.comments.map((comment) => comment.anchor?.text)).toEqual([
      "one two",
      "two three",
      "",
    ]);
    expect(result.comments[2].anchor).toMatchObject({
      kind: "point",
      start: { offset: 13 },
      end: { offset: 13 },
    });
    expect(result.comments.every((comment) => comment.bodyMissing)).toBe(true);
  });

  it("uses the selected equation placeholder consistently in anchors and run offsets", () => {
    const equation = "<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>";
    const xml = document(
      `<w:p>${run("A ")}<w:commentRangeStart w:id="0"/>${equation}<w:commentRangeEnd w:id="0"/>${reference()}${run(" B")}</w:p>`
    );
    const result = parseDocumentXmlToDocument(
      { documentXml: xml, commentsXml: comments(comment("0", `<w:p>${equation}</w:p>`)) },
      { includeComments: true, includeMathML: true, includeRawXml: true }
    );
    expect(result.comments[0].anchor?.text).toBe("<jxon:equation>");
    expect(result.paragraphs[0].runs.map((run) => run.offset)).toEqual([0, 2, 17]);
    expect(result.comments[0].body[0]).toMatchObject({
      runs: [{ type: "math", math: { omml: equation } }],
    });
  });

  it("reports ambiguous anchors, absent references, invalid dates and orphan bodies", () => {
    const xml = document(
      `<w:p><w:commentRangeStart w:id="0"/>${run("a")}<w:commentRangeStart w:id="0"/><w:commentRangeEnd w:id="0"/>${reference()}<w:commentRangeStart w:id="2"/>${run("b")}<w:commentRangeEnd w:id="2"/></w:p>`
    );
    const result = parseDocumentXmlToDocument(
      {
        documentXml: xml,
        commentsXml: comments(comment("1", p("Orphan")).replace("2026-10-29T12:00:00Z", "bad")),
      },
      { includeComments: true }
    );
    expect(result.comments.find((comment) => comment.id === "0")?.anchor).toBeUndefined();
    expect(result.warnings).toContain("Comment 0 has duplicate start markers.");
    expect(result.warnings).toContain("Comment 2 has no reference marker.");
    expect(result.warnings).toContain("Comment 1 has no body anchor.");
    expect(result.warnings).toContain("Comment 1 has an invalid date.");
  });

  it("rejects malformed comment XML and duplicate comment identities", () => {
    expect(() =>
      parseDocumentXmlToDocument(
        { ...source(), commentsXml: "<broken>" },
        { includeComments: true }
      )
    ).toThrow("Invalid XML");
    expect(() =>
      parseDocumentXmlToDocument(
        { ...source(), commentsXml: comments(comment("0", p("one")) + comment("0", p("two"))) },
        { includeComments: true }
      )
    ).toThrow("duplicate comment id");
  });

  it("retains exact source locations for duplicate paragraphs and comment bodies", () => {
    const parts = source();
    const repeated = p("same &amp; 😀");
    const xml = document(`${repeated}\r\n${repeated}`);
    const result = parseDocumentXmlToDocument(
      { ...parts, documentXml: xml },
      { includeComments: true, includeRawXml: true, includeParagraphXml: false }
    );
    for (const paragraph of result.paragraphs) {
      expect(paragraph.xml).toBe("");
      expect(paragraph.source && xml.slice(paragraph.source.start, paragraph.source.end)).toBe(
        repeated
      );
      const run = paragraph.runs[0];
      expect(run.source && xml.slice(run.source.start, run.source.end)).toBe(run.rawXml);
    }
    expect(result.paragraphs[0].source?.start).not.toBe(result.paragraphs[1].source?.start);
    const bodyParagraph = result.comments[0].body[0];
    if (bodyParagraph.blockType !== "paragraph") throw new Error("Expected paragraph");
    expect(
      bodyParagraph.source &&
        parts.commentsXml?.slice(bodyParagraph.source.start, bodyParagraph.source.end)
    ).toContain("Please use controller.");
    expect(
      bodyParagraph.runs[0].source &&
        parts.commentsXml?.slice(
          bodyParagraph.runs[0].source.start,
          bodyParagraph.runs[0].source.end
        )
    ).toBe(bodyParagraph.runs[0].rawXml);
  });
});

describe("Word package entrypoints", () => {
  it("loads main-body media from Flat OPC without assigning it to comment-local relationships", () => {
    const image =
      '<w:r><w:drawing><wp:inline xmlns:wp="urn:wp"><a:graphic xmlns:a="urn:a"><a:graphicData><pic:pic xmlns:pic="urn:pic"><pic:blipFill><a:blip xmlns:r="urn:r" r:embed="rId1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
    const parts = {
      documentXml: document(`<w:p>${image}</w:p>`),
      commentsXml: comments(comment("0", `<w:p>${image}</w:p>`)),
    };
    const rels =
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image.png"/></Relationships>';
    const extras = `<pkg:part pkg:name="/word/_rels/document.xml.rels"><pkg:xmlData>${rels}</pkg:xmlData></pkg:part><pkg:part pkg:name="/word/media/image.png" pkg:contentType="image/png"><pkg:binaryData>AQID</pkg:binaryData></pkg:part>`;
    const xml = packageXml(parts).replace("</pkg:package>", `${extras}</pkg:package>`);
    const result = parseFlatOpcToDocument(xml, { includeComments: true, includeImages: true });
    expect(result.paragraphs[0].runs[0]).toMatchObject({
      type: "image",
      image: { data: "AQID", contentType: "image/png" },
    });
    const body = result.comments[0].body[0];
    if (body.blockType !== "paragraph") throw new Error("Expected paragraph");
    expect(body.runs[0].image?.relationshipId).toBe("rId1");
    expect(body.runs[0].image?.data).toBeUndefined();
  });
  it("extracts optional comment parts from Flat OPC as verbatim source strings", () => {
    const parts = source();
    const flatOpc = packageXml(parts, "p");
    const extracted = parseFlatOpcParts(flatOpc, { includeComments: true });
    expect(extracted.commentsXml).toBe(`\r\n${parts.commentsXml}\r\n`);
    expect(parseFlatOpcParts(flatOpc).commentsXml).toBeUndefined();
    expect(
      parseFlatOpcToDocument(flatOpc, { includeComments: true }).comments[0].anchor?.text
    ).toBe("sensor");
    expect(flatOpc).toContain(extracted.documentXml);
  });
});

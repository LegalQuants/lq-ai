import { describe, expect, it } from "vitest";
import { asIsoTimestamp } from "../docxTypes";
import { documentToJsonFXP, paragraphTextV2 } from "../DocxToJson";
import {
  type DocumentOperation,
  diffSegments,
  editDocumentXml,
  paragraphReferences,
  previewDocumentOperation,
  readDocumentParagraphs,
  readDocumentWithComments,
  resolveReference,
  changeSearchTexts,
  missingDocumentEdits,
  rebaseOperation,
  textsAfterEdits,
  textsAfterEditsInOrder,
  editDocumentXmlInOrder,
} from "../docxDocumentEdits";
import type { TrackedRevision } from "../docxTrackedEdits";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const document = (body: string) =>
  `<w:document xmlns:w="${W}"><w:body>${body}</w:body></w:document>`;
const revision = (): TrackedRevision => ({
  author: "Me",
  date: asIsoTimestamp("2026-10-30T00:00:00Z"),
  ids: { next: 100 },
});
const source = document(
  '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>Title</w:t></w:r></w:p>' +
    "<w:p><w:r><w:t>First body paragraph.</w:t></w:r></w:p>" +
    '<w:p><w:pPr><w:sectPr><w:pgSz w:w="12240"/></w:sectPr></w:pPr><w:r><w:t>Last one.</w:t></w:r></w:p>'
);
const texts = (xml: string) => readDocumentParagraphs(xml).map((paragraph) => paragraph.text);
const reviewTexts = (xml: string) =>
  documentToJsonFXP(xml).map((paragraph) =>
    paragraphTextV2(paragraph.runs, { includeDeletions: true })
  );

describe("editDocumentXml", () => {
  it("replaces, rewrites, inserts and deletes as tracked changes", () => {
    const edited = editDocumentXml(
      source,
      [
        { kind: "replace", paragraph: 0, find: "Title", replace: "Heading" },
        { kind: "rewrite", paragraph: 1, text: "First paragraph of the body." },
        { kind: "insertParagraph", after: 1, text: "New one.\nAnd another." },
        { kind: "deleteParagraph", paragraph: 2 },
      ],
      revision(),
      texts(source)
    );
    expect(texts(edited)).toEqual([
      "Heading",
      "First paragraph of the body.",
      "New one.",
      "And another.",
      "",
    ]);
    // The deletion is tracked: the text is still there to review, and so is its section break.
    expect(reviewTexts(edited).at(-1)).toBe("Last one.");
    expect(edited).toContain('<w:pPr><w:rPr><w:del w:id="');
    expect(edited.match(/<w:sectPr>/g)).toHaveLength(1);
  });

  it("copies the paragraph style and run formatting of the paragraph it follows", () => {
    const edited = editDocumentXml(
      source,
      [{ kind: "insertParagraph", after: -1, text: "Before everything" }],
      revision()
    );
    expect(texts(edited)[0]).toBe("Before everything");
    expect(edited).toContain(
      '<w:p><w:pPr><w:pStyle w:val="Heading1"/><w:rPr><w:ins w:id="100" w:author="Me" w:date="2026-10-30T00:00:00Z"/></w:rPr></w:pPr>' +
        '<w:ins w:id="101" w:author="Me" w:date="2026-10-30T00:00:00Z"><w:r><w:rPr><w:b/></w:rPr>'
    );
  });

  it("does not copy a section break into an inserted paragraph", () => {
    const edited = editDocumentXml(
      source,
      [{ kind: "insertParagraph", after: 2, text: "Tail" }],
      revision()
    );
    expect(edited.match(/<w:sectPr>/g)).toHaveLength(1);
    expect(texts(edited).at(-1)).toBe("Tail");
  });

  it("refuses edits against text the caller hasn't seen, and allows the rest", () => {
    const stale = texts(source).map((text, index) => (index === 1 ? "Something else" : text));
    expect(() =>
      editDocumentXml(source, [{ kind: "deleteParagraph", paragraph: 0 }], revision(), stale)
    ).not.toThrow();
    expect(() =>
      editDocumentXml(source, [{ kind: "deleteParagraph", paragraph: 0 }], revision(), ["Title"])
    ).toThrow(/has 3 paragraphs, not the 1/);
    expect(() =>
      editDocumentXml(source, [{ kind: "rewrite", paragraph: 1, text: "x" }], revision(), stale)
    ).toThrow(/Paragraph 1 has changed/);
  });

  it("picks one occurrence, and explains a missing one", () => {
    const xml = document("<w:p><w:r><w:t>a b a b a</w:t></w:r></w:p>");
    const edited = editDocumentXml(
      xml,
      [{ kind: "replace", paragraph: 0, find: "a", replace: "c", occurrence: 2 }],
      revision()
    );
    expect(texts(edited)).toEqual(["a b c b a"]);
    expect(() =>
      editDocumentXml(
        xml,
        [{ kind: "replace", paragraph: 0, find: "a", replace: "c", occurrence: 4 }],
        revision()
      )
    ).toThrow(/has 3 of "a", not 4/);
    expect(() =>
      editDocumentXml(xml, [{ kind: "replace", paragraph: 0, find: "z", replace: "c" }], revision())
    ).toThrow(/is not in paragraph 0/);
  });

  it("refuses to edit and delete the same paragraph", () => {
    expect(() =>
      editDocumentXml(
        source,
        [
          { kind: "rewrite", paragraph: 1, text: "x" },
          { kind: "deleteParagraph", paragraph: 1 },
        ],
        revision()
      )
    ).toThrow(/both edited and deleted/);
  });

  it("deletes a paragraph outright as a plain write", () => {
    const edited = editDocumentXml(source, [{ kind: "deleteParagraph", paragraph: 1 }], null);
    expect(texts(edited)).toEqual(["Title", "Last one."]);
  });
});

describe("previewDocumentOperation", () => {
  const paragraphs = ["The quick brown fox.", "Second."];

  it("shows a replace as the words it deletes and inserts", () => {
    expect(
      previewDocumentOperation(paragraphs, {
        kind: "replace",
        paragraph: 0,
        find: "quick",
        replace: "slow",
      })
    ).toEqual({
      kind: "edit",
      segments: [
        { kind: "same", text: "The " },
        { kind: "delete", text: "quick" },
        { kind: "insert", text: "slow" },
        { kind: "same", text: " brown fox." },
      ],
    });
  });

  it("reports an edit that would fail, with the same message", () => {
    expect(
      previewDocumentOperation(paragraphs, {
        kind: "replace",
        paragraph: 1,
        find: "x",
        replace: "y",
      })
    ).toEqual({ kind: "error", message: '"x" is not in paragraph 1.' });
    expect(previewDocumentOperation(paragraphs, { kind: "deleteParagraph", paragraph: 5 })).toEqual(
      {
        kind: "error",
        message: "There is no paragraph 5.",
      }
    );
  });

  it("shows inserted and deleted paragraphs whole", () => {
    expect(
      previewDocumentOperation(paragraphs, { kind: "insertParagraph", after: -1, text: "New" })
    ).toEqual({ kind: "insert", segments: [{ kind: "insert", text: "New" }] });
    expect(previewDocumentOperation(paragraphs, { kind: "deleteParagraph", paragraph: 1 })).toEqual(
      {
        kind: "delete",
        segments: [{ kind: "delete", text: "Second." }],
      }
    );
  });
});

describe("diffSegments", () => {
  it("cuts long unchanged text down to the part beside the change", () => {
    const text = `${"a".repeat(100)} word ${"b".repeat(100)}`;
    const segments = diffSegments(text, [{ start: 101, end: 105, insert: "term" }]);
    expect(segments.map((segment) => segment.kind)).toEqual(["same", "delete", "insert", "same"]);
    expect(segments[0].text).toBe(`…${"a".repeat(39)} `);
    expect(segments[3].text).toBe(` ${"b".repeat(39)}…`);
  });
});

describe("paragraph references", () => {
  const level = (ilvl: number, numFmt: string, lvlText: string) =>
    `<w:lvl w:ilvl="${ilvl}"><w:start w:val="1"/><w:numFmt w:val="${numFmt}"/><w:lvlText w:val="${lvlText}"/></w:lvl>`;
  const numbering =
    `<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0">` +
    level(0, "decimal", "§%1.") +
    level(1, "lowerLetter", "%2.") +
    level(2, "lowerRoman", "(%3)") +
    `</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>` +
    `<w:abstractNum w:abstractNumId="1">${level(0, "decimal", "%1.")}${level(1, "decimal", "%1.%2.")}</w:abstractNum>` +
    `<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;
  const listed = (text: string, numId: number, ilvl: number) =>
    `<w:p><w:pPr><w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
  const xml = document(
    listed("Six", 1, 0) +
      listed("Six a", 1, 1) +
      listed("Six a i", 1, 2) +
      listed("Six a ii", 1, 2) +
      "<w:p><w:r><w:t>Plain</w:t></w:r></w:p>" +
      listed("Six b", 1, 1) +
      listed("One", 2, 0) +
      listed("One one", 2, 1)
  );
  const paragraphs = readDocumentParagraphs(xml, numbering);

  it("joins the labels of the levels above, and keeps a label that repeats its parent", () => {
    expect(paragraphReferences(paragraphs)).toEqual([
      "§1",
      "§1.a",
      "§1.a.(i)",
      "§1.a.(ii)",
      undefined,
      "§1.b",
      "1",
      "1.1",
    ]);
  });

  it("finds a paragraph by its reference however it is written", () => {
    const references = paragraphReferences(paragraphs);
    expect(resolveReference(references, "§1.a.(ii)")).toBe(3);
    expect(resolveReference(references, "§ 1.A.(ii).")).toBe(3);
    expect(resolveReference(references, "1.1")).toBe(7);
    expect(() => resolveReference(references, "1")).toThrow(/matches paragraphs 0, 6/);
    expect(() => resolveReference(references, "1", (index) => `p${index}`)).toThrow(
      /matches paragraphs p0, p6/
    );
    expect(() => resolveReference(references, "9")).toThrow('No paragraph is numbered "9".');
  });
});

describe("tables", () => {
  const p = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
  const cell = (...content: string[]) =>
    `<w:tc><w:tcPr><w:tcW w:w="100"/></w:tcPr>${content.join("")}</w:tc>`;
  const table = (...rows: string[][]) =>
    `<w:tbl><w:tblPr/><w:tblGrid/>${rows.map((row) => `<w:tr><w:trPr/>${row.join("")}</w:tr>`).join("")}</w:tbl>`;
  const withTables = document(
    p("Before") +
      table(
        [cell(p("A1"), p("A1 again")), cell(p("B1"))],
        [cell(p("A2"), table([cell(p("Inner"))]), p("A2 after"))]
      ) +
      p("After")
  );

  it("numbers table paragraphs in reading order and says which cell each is in", () => {
    const paragraphs = readDocumentParagraphs(withTables);
    expect(paragraphs.map((paragraph) => paragraph.text)).toEqual([
      "Before",
      "A1",
      "A1 again",
      "B1",
      "A2",
      "Inner",
      "A2 after",
      "After",
    ]);
    expect(paragraphs.map((paragraph) => paragraph.cell)).toEqual([
      undefined,
      { table: 0, row: 0, cell: 0, depth: 1, lastInCell: false },
      { table: 0, row: 0, cell: 0, depth: 1, lastInCell: true },
      { table: 0, row: 0, cell: 1, depth: 1, lastInCell: true },
      { table: 0, row: 1, cell: 0, depth: 1, lastInCell: false },
      { table: 1, row: 0, cell: 0, depth: 2, lastInCell: true },
      { table: 0, row: 1, cell: 0, depth: 1, lastInCell: true },
      undefined,
    ]);
  });

  it("counts an empty self-closing cell", () => {
    const xml = document(table([cell(p("A")), "<w:tc/>", cell(p("C"))]) + p("After"));
    expect(readDocumentParagraphs(xml)[1].cell).toMatchObject({ row: 0, cell: 2 });
  });

  it("empties the last paragraph of a cell instead of deleting its mark", () => {
    const edited = editDocumentXml(
      withTables,
      [
        { kind: "deleteParagraph", paragraph: 1 },
        { kind: "deleteParagraph", paragraph: 3 },
      ],
      revision(),
      texts(withTables)
    );
    const paragraphs = readDocumentParagraphs(edited);
    // A1 has more after it in its cell, so its mark goes; B1 is its cell's last paragraph.
    expect(paragraphs[1].xml).toContain('<w:pPr><w:rPr><w:del w:id="');
    expect(paragraphs[3].xml).toContain("<w:delText");
    expect(paragraphs[3].xml).not.toContain("<w:pPr>");
    expect(reviewTexts(edited).slice(1, 4)).toEqual(["A1", "A1 again", "B1"]);
    expect(texts(edited).slice(1, 4)).toEqual(["", "A1 again", ""]);
  });

  it("keeps the last paragraph of a cell on a plain write too", () => {
    const edited = editDocumentXml(withTables, [{ kind: "deleteParagraph", paragraph: 3 }], null);
    expect(texts(edited)[3]).toBe("");
    expect(texts(edited)).toHaveLength(8);
  });
});

describe("comments", () => {
  const W14 = "http://schemas.microsoft.com/office/word/2010/wordml";
  const W15 = "http://schemas.microsoft.com/office/word/2012/wordml";
  const run = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`;
  const p = (text: string) => `<w:p>${run(text)}</w:p>`;
  const body = (paraId: string, text: string) => `<w:p w14:paraId="${paraId}">${run(text)}</w:p>`;
  const comment = (id: string, author: string, paraId: string, text: string) =>
    `<w:comment w:id="${id}" w:author="${author}" w:date="2026-10-29T12:00:00Z">${body(paraId, text)}</w:comment>`;
  const documentXml = document(
    p("Title") +
      `<w:p>${run("The ")}<w:commentRangeStart w:id="0"/>${run("sensor")}<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>${run(" reads.")}</w:p>` +
      `<w:p><w:commentRangeStart w:id="2"/>${run("Spans")}</w:p><w:p>${run("two")}<w:commentRangeEnd w:id="2"/><w:r><w:commentReference w:id="2"/></w:r></w:p>`
  );
  const commentsXml = `<w:comments xmlns:w="${W}" xmlns:w14="${W14}">${
    comment("0", "Reviewer", "AAAA", "Say controller.") +
    comment("1", "Author", "BBBB", "Done.") +
    comment("2", "Reviewer", "CCCC", "Merge these.")
  }</w:comments>`;
  const commentsExtendedXml = `<w15:commentsEx xmlns:w15="${W15}"><w15:commentEx w15:paraId="AAAA" w15:done="1"/><w15:commentEx w15:paraId="BBBB" w15:paraIdParent="AAAA"/><w15:commentEx w15:paraId="CCCC"/></w15:commentsEx>`;

  it("reads comment threads against the paragraphs the edits address", () => {
    const read = readDocumentWithComments({ documentXml, commentsXml, commentsExtendedXml });
    expect(read.paragraphs.map((paragraph) => paragraph.text)).toEqual(texts(documentXml));
    expect(read.warnings).toEqual([]);
    const at = (paragraph: number, offset: number) => ({ paragraphId: `p:${paragraph}`, offset });
    expect(read.comments).toMatchObject([
      {
        id: "0",
        author: "Reviewer",
        date: "2026-10-29T12:00:00Z",
        text: "Say controller.",
        resolved: true,
        anchor: { kind: "range", start: at(1, 4), end: at(1, 10), text: "sensor" },
      },
      { id: "1", parentId: "0", author: "Author", text: "Done.", resolved: false },
      {
        id: "2",
        text: "Merge these.",
        resolved: false,
        anchor: { kind: "range", start: at(2, 0), end: at(3, 3), text: "Spans\ntwo" },
      },
    ]);
  });

  it("reports a comment whose body isn't there", () => {
    const read = readDocumentWithComments({ documentXml });
    expect(read.warnings).toContain("Comment 0 has no body in this document.");
  });

  it("skips only unsafe rows even without a comments part", () => {
    const result = editDocumentXmlInOrder(
      documentXml,
      [
        { kind: "replace", paragraph: 1, find: "The sensor reads", replace: "It works" },
        { kind: "replace", paragraph: 1, find: "reads", replace: "runs" },
        { kind: "deleteParagraph", paragraph: 2 },
        { kind: "rewrite", paragraph: 3, text: "three" },
      ],
      revision(),
      ["Title", "The sensor reads.", "Spans", "two"]
    );
    expect(result.applied).toEqual([1]);
    expect(result.failed.map((row) => row.position)).toEqual([0, 2, 3]);
    expect(result.failed.every((row) => row.reason.includes("remove a comment"))).toBe(true);
    expect(readDocumentWithComments(result).comments[0].anchor?.text).toBe("sensor");
  });

  it("protects a point comment and a range split across multiple approved rows", () => {
    const point = document(
      `<w:p>${run("a")}<w:r><w:commentReference w:id="1"/></w:r>${run("b")}</w:p>`
    );
    expect(() =>
      editDocumentXml(point, [{ kind: "deleteParagraph", paragraph: 0 }], revision())
    ).toThrow(/comment/);
    expect(() =>
      editDocumentXml(
        documentXml,
        [
          { kind: "replace", paragraph: 1, find: "sen", replace: "x" },
          { kind: "replace", paragraph: 1, find: "sor", replace: "y" },
        ],
        revision()
      )
    ).toThrow(/comment/);
  });

  it("keeps the comment markers through unrelated edits", () => {
    const edited = editDocumentXml(
      documentXml,
      [
        { kind: "rewrite", paragraph: 1, text: "The sensor works." },
        { kind: "deleteParagraph", paragraph: 0 },
      ],
      revision()
    );
    for (const marker of [
      '<w:commentRangeStart w:id="0"/>',
      '<w:commentRangeEnd w:id="0"/>',
      '<w:commentReference w:id="0"/>',
      '<w:commentRangeStart w:id="2"/>',
    ])
      expect(edited).toContain(marker);
    const read = readDocumentWithComments({
      documentXml: edited,
      commentsXml,
      commentsExtendedXml,
    });
    expect(read.comments.find((entry) => entry.id === "0")?.anchor).toBeDefined();
  });
});

describe("objects", () => {
  const M = "http://schemas.openxmlformats.org/officeDocument/2006/math";
  const xml = `<w:document xmlns:w="${W}" xmlns:m="${M}"><w:body><w:p><w:r><w:t xml:space="preserve">Area </w:t></w:r><m:oMath><m:r><m:t>x</m:t></m:r></m:oMath><w:r><w:t xml:space="preserve"> here.</w:t></w:r></w:p></w:body></w:document>`;
  const edit = (operation: DocumentOperation) => () =>
    editDocumentXml(xml, [operation], revision());

  it("edits around an equation and keeps it", () => {
    const edited = editDocumentXml(
      xml,
      [{ kind: "rewrite", paragraph: 0, text: "The area <jxon:equation> is here." }],
      revision()
    );
    expect(edited).toContain("<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>");
  });

  it("refuses to remove, add or copy an object", () => {
    expect(edit({ kind: "rewrite", paragraph: 0, text: "Area here." })).toThrow(
      "would remove an equation"
    );
    expect(
      edit({ kind: "rewrite", paragraph: 0, text: "Area <jxon:equation> and <jxon:equation>." })
    ).toThrow("objects can't be added");
    expect(edit({ kind: "insertParagraph", after: 0, text: "See <jxon:image>." })).toThrow(
      "objects can't be added"
    );
  });
});

describe("missingDocumentEdits", () => {
  const operations: DocumentOperation[] = [
    { kind: "replace", paragraph: 0, find: "Title", replace: "Heading" },
    { kind: "rewrite", paragraph: 1, text: "First paragraph of the body." },
    { kind: "insertParagraph", after: 1, text: "New one.\nAnd another." },
    { kind: "deleteParagraph", paragraph: 2 },
  ];

  it("finds every operation in the document editDocumentXml wrote", () => {
    const edited = editDocumentXml(source, operations, revision(), texts(source));
    expect(missingDocumentEdits(texts(source), texts(edited), operations)).toEqual([]);
  });

  it("reports the operations whose result isn't in the document", () => {
    const untouched = texts(source);
    expect(missingDocumentEdits(untouched, untouched, operations)).toEqual([0, 1, 2, 3]);
    // A later write that put an earlier batch back: only the second batch is there.
    const first = operations.slice(0, 2);
    const second = operations.slice(2);
    const afterFirst = editDocumentXml(source, first, revision(), untouched);
    const lost = editDocumentXml(source, second, revision(), untouched);
    expect(missingDocumentEdits(texts(afterFirst), texts(lost), second)).toEqual([]);
    expect(missingDocumentEdits(untouched, texts(lost), first)).toEqual([0, 1]);
  });

  it("requires replacements at their edited paragraph positions", () => {
    const before = ["A", "B", "Unrelated"];
    const swap: DocumentOperation[] = [
      { kind: "rewrite", paragraph: 0, text: "B" },
      { kind: "rewrite", paragraph: 1, text: "A" },
    ];
    expect(missingDocumentEdits(before, before, swap)).toEqual([0, 1]);
    expect(missingDocumentEdits(before, ["B", "B", "Unrelated"], swap)).toEqual([1]);
    expect(missingDocumentEdits(before, ["B", "A", "Changed elsewhere"], swap)).toEqual([]);
  });

  it("checks each insertion and the tracked empty paragraph at their final positions", () => {
    const before = ["Anchor", "Remove me", "Tail"];
    const edits: DocumentOperation[] = [
      { kind: "insertParagraph", after: 0, text: "First\nSecond" },
      { kind: "deleteParagraph", paragraph: 1 },
      { kind: "insertParagraph", after: -1, text: "Intro" },
      { kind: "insertParagraph", after: 0, text: "Third" },
    ];
    const correct = ["Intro", "Anchor", "First", "Second", "Third", "", "Tail"];
    const swapped = ["Intro", "Anchor", "First", "", "Third", "Second", "Tail"];
    expect(missingDocumentEdits(before, correct, edits)).toEqual([]);
    expect(missingDocumentEdits(before, swapped, edits)).toEqual([0, 1]);
  });

  it("reports the whole batch if the read-back paragraph count differs", () => {
    const before = ["A", "B"];
    const edits: DocumentOperation[] = [
      { kind: "rewrite", paragraph: 0, text: "C" },
      { kind: "insertParagraph", after: 0, text: "New" },
    ];
    expect(missingDocumentEdits(before, ["C", "B"], edits)).toEqual([0, 1]);
  });

  it("checks several edits to one paragraph by its final text", () => {
    const both: DocumentOperation[] = [
      { kind: "replace", paragraph: 1, find: "First", replace: "Second" },
      { kind: "replace", paragraph: 1, find: "body", replace: "text" },
    ];
    const edited = editDocumentXml(source, both, revision(), texts(source));
    expect(texts(edited)[1]).toBe("Second text paragraph.");
    expect(missingDocumentEdits(texts(source), texts(edited), both)).toEqual([]);
  });
});

describe("applying a proposal a row at a time", () => {
  const original = texts(source);
  const write = (xml: string, operations: DocumentOperation[], expected: string[]) =>
    editDocumentXml(xml, operations, revision(), expected);

  it("reads back what textsAfterEdits says", () => {
    const operations: DocumentOperation[] = [
      { kind: "replace", paragraph: 0, find: "Title", replace: "Heading" },
      { kind: "insertParagraph", after: -1, text: "Before" },
      { kind: "insertParagraph", after: 1, text: "New one.\nAnd another." },
      { kind: "deleteParagraph", paragraph: 2 },
    ];
    expect(textsAfterEdits(original, operations)).toEqual(
      texts(write(source, operations, original))
    );
  });

  it("makes the rest of a proposal after some of it went in on its own", () => {
    const first: DocumentOperation[] = [
      { kind: "insertParagraph", after: -1, text: "Before" },
      { kind: "replace", paragraph: 1, find: "First", replace: "Second" },
    ];
    const rest: DocumentOperation[] = [
      // The same paragraph as an earlier row, addressed as it was before any of them.
      { kind: "replace", paragraph: 1, find: "body", replace: "text" },
      { kind: "insertParagraph", after: -1, text: "Also before" },
      { kind: "insertParagraph", after: 2, text: "Tail" },
    ];
    let xml = source;
    const applied: DocumentOperation[] = [];
    for (const operation of first) {
      xml = write(xml, [rebaseOperation(operation, applied)], textsAfterEdits(original, applied));
      applied.push(operation);
    }
    const expected = textsAfterEdits(original, applied);
    expect(texts(xml)).toEqual(expected);
    const edited = write(
      xml,
      rest.map((operation) => rebaseOperation(operation, applied, original)),
      expected
    );
    expect(texts(edited)).toEqual(textsAfterEdits(original, [...first, ...rest]));
    expect(texts(edited)).toEqual([
      "Before",
      "Also before",
      "Title",
      "Second text paragraph.",
      "Last one.",
      "Tail",
    ]);
  });
});

describe("changeSearchTexts", () => {
  const segments = diffSegments("In some systems, phase array antennas are used.", [
    { start: 17, end: 22, insert: "phased" },
  ]);

  it("searches for the deleted text before the edit and the inserted text after it", () => {
    expect(changeSearchTexts(segments, false)[0]).toBe(
      "In some systems, phase array antennas are used."
    );
    expect(changeSearchTexts(segments, false)).toContain("phase");
    expect(changeSearchTexts(segments, true)[0]).toBe(
      "In some systems, phased array antennas are used."
    );
    expect(changeSearchTexts(segments, true)).toContain("phased");
  });

  it("keeps only the text beside the change when the rest is elided", () => {
    const long = `${"a".repeat(100)} phase array ${"b".repeat(100)}`;
    const elided = diffSegments(long, [{ start: 101, end: 106, insert: "phased" }]);
    const [first] = changeSearchTexts(elided, true);
    expect(first).not.toContain("…");
    expect(first).toContain("phased array");
  });

  it("returns nothing for an unchanged paragraph", () => {
    expect(changeSearchTexts([{ kind: "same", text: "Same." }], false)).toEqual([]);
  });
});

describe("applying a proposal's rows in order", () => {
  const typo = document(
    "<w:p><w:r><w:t>Teh agrement ends when the agrement is terminated.</w:t></w:r></w:p>" +
      "<w:p><w:r><w:t>Second paragraph.</w:t></w:r></w:p>"
  );
  // A word fixed everywhere, then a phrase containing it: the edits overlap, which a single
  // editDocumentXml refuses.
  const overlapping: DocumentOperation[] = [
    { kind: "replace", paragraph: 0, find: "the agrement is terminated", replace: "it ends" },
    { kind: "replace", paragraph: 0, find: "agrement", replace: "agreement" },
  ];

  it("is what a single editDocumentXml can't do", () => {
    expect(() => editDocumentXml(typo, overlapping, revision(), texts(typo))).toThrow(
      "overlaps the previous edit"
    );
  });

  it("makes overlapping rows one after another in one document", () => {
    const result = editDocumentXmlInOrder(typo, overlapping, revision(), texts(typo));
    expect(result.applied).toEqual([0, 1]);
    expect(result.failed).toEqual([]);
    expect(texts(result.documentXml)[0]).toBe("Teh agreement ends when it ends.");
    expect(result.texts).toEqual(texts(result.documentXml));
  });

  it("leaves out a row that can't be made and makes the rest", () => {
    const result = editDocumentXmlInOrder(
      typo,
      [
        { kind: "replace", paragraph: 0, find: "agrement", replace: "agreement" },
        // Gone once the first row is in.
        { kind: "replace", paragraph: 0, find: "the agrement is", replace: "it is" },
        { kind: "replace", paragraph: 0, find: "Teh", replace: "The" },
      ],
      revision(),
      texts(typo)
    );
    expect(result.applied).toEqual([0, 2]);
    expect(result.failed).toEqual([
      { position: 1, reason: '"the agrement is" is not in paragraph 0.' },
    ]);
    expect(texts(result.documentXml)[0]).toBe(
      "The agreement ends when the agreement is terminated."
    );
  });

  it("only successful edits reserve the original paragraph for whole-row conflicts", () => {
    const before = texts(typo);
    const rows: DocumentOperation[] = [
      { kind: "insertParagraph", after: -1, text: "Heading" },
      { kind: "replace", paragraph: 1, find: "absent", replace: "ignored" },
      { kind: "rewrite", paragraph: 1, text: "New clause." },
      { kind: "deleteParagraph", paragraph: 1 },
      { kind: "rewrite", paragraph: 1, text: "Other clause." },
      { kind: "rewrite", paragraph: 0, text: "First clause." },
    ];
    const result = editDocumentXmlInOrder(typo, rows, revision(), before);
    expect(result.applied).toEqual([0, 2, 5]);
    expect(result.failed.map((row) => row.position)).toEqual([1, 3, 4]);
    expect(texts(result.documentXml)).toEqual(["Heading", "First clause.", "New clause."]);
    const applied = result.applied.map((position) => rows[position]);
    expect(missingDocumentEdits(before, result.texts, applied)).toEqual([]);
    expect(() => rebaseOperation(rows[3], applied, before)).toThrow("already changed");
    expect(() => textsAfterEditsInOrder(before, [...applied, rows[4]])).toThrow("already changed");
  });

  it("moves later rows past the paragraphs earlier ones inserted", () => {
    const result = editDocumentXmlInOrder(
      typo,
      [
        { kind: "insertParagraph", after: -1, text: "Heading" },
        { kind: "replace", paragraph: 1, find: "Second", replace: "2nd" },
      ],
      revision(),
      texts(typo)
    );
    expect(result.failed).toEqual([]);
    expect(texts(result.documentXml)).toEqual([
      "Heading",
      "Teh agrement ends when the agrement is terminated.",
      "2nd paragraph.",
    ]);
  });

  it.each([false, true])("returns live text (stale row: %s)", (includeStaleRow: boolean) => {
    const stale = ["Something else.", "Second paragraph."];
    const operations: DocumentOperation[] = [
      { kind: "replace", paragraph: 1, find: "Second", replace: "2nd" },
    ];
    if (includeStaleRow) {
      operations.push({ kind: "rewrite", paragraph: 0, text: "Proposed text." });
    }

    const result = editDocumentXmlInOrder(typo, operations, revision(), stale);
    expect(result.applied).toEqual([0]);
    expect(result.failed.map(({ position }) => position)).toEqual(includeStaleRow ? [1] : []);
    if (includeStaleRow) expect(result.failed[0].reason).toContain("has changed");
    expect(result.texts).toEqual([
      "Teh agrement ends when the agrement is terminated.",
      "2nd paragraph.",
    ]);
    expect(result.texts).toEqual(texts(result.documentXml));
  });

  it("fails every row when the document changed since it was read", () => {
    const stale = ["Teh agrement starts when the agrement is terminated.", "Second paragraph."];
    const result = editDocumentXmlInOrder(typo, overlapping, revision(), stale);
    expect(result.applied).toEqual([]);
    expect(result.failed.map((failure) => failure.position)).toEqual([0, 1]);
    expect(result.documentXml).toBe(typo);
    expect(result.texts).toEqual(texts(typo));
  });

  it("predicts the texts in order, and checks the read-back the same way", () => {
    const before = texts(typo);
    const expected = textsAfterEditsInOrder(before, overlapping);
    expect(expected[0]).toBe("Teh agreement ends when it ends.");
    const written = editDocumentXmlInOrder(typo, overlapping, revision(), before);
    expect(missingDocumentEdits(before, texts(written.documentXml), overlapping)).toEqual([]);
    expect(missingDocumentEdits(before, before, overlapping)).toEqual([0, 1]);
  });
});

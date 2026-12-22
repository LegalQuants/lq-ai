import { describe, expect, it } from "vitest";
import { readDocumentParagraphs, readDocumentWithComments } from "../../docx/docxDocumentEdits";
import { toCommentedSnapshot, toLiveDocumentSnapshot } from "../snapshot";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const W14 = "http://schemas.microsoft.com/office/word/2010/wordml";
const W15 = "http://schemas.microsoft.com/office/word/2012/wordml";
const document = (body: string) =>
  `<w:document xmlns:w="${W}"><w:body>${body}</w:body></w:document>`;
const run = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`;
const p = (text: string) => `<w:p>${run(text)}</w:p>`;

describe("toLiveDocumentSnapshot", () => {
  it("gives each paragraph an id, and keeps the ids of unchanged paragraphs on a re-read", () => {
    const first = toLiveDocumentSnapshot(readDocumentParagraphs(document(p("A") + p("B"))));
    const again = toLiveDocumentSnapshot(
      readDocumentParagraphs(document(p("New") + p("A") + p("B"))),
      undefined,
      first
    );
    expect(again.paragraphs.slice(1).map((paragraph) => paragraph.id)).toEqual(
      first.paragraphs.map((paragraph) => paragraph.id)
    );
    expect(again.paragraphs.map((paragraph) => paragraph.index)).toEqual([0, 1, 2]);
  });

  it("carries a table paragraph's cell without the library's depth and last-in-cell marks", () => {
    const xml = document(
      p("Before") + `<w:tbl><w:tr><w:tc>${p("A")}</w:tc><w:tc>${p("B")}</w:tc></w:tr></w:tbl>`
    );
    const snapshot = toLiveDocumentSnapshot(readDocumentParagraphs(xml));
    expect(snapshot.paragraphs.map((paragraph) => paragraph.cell)).toEqual([
      undefined,
      { table: 0, row: 0, cell: 0 },
      { table: 0, row: 0, cell: 1 },
    ]);
  });
});

describe("toCommentedSnapshot", () => {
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

  it("places each thread on its paragraphs, with its replies under it", () => {
    const read = readDocumentWithComments({ documentXml, commentsXml, commentsExtendedXml });
    expect(toCommentedSnapshot(read).comments).toEqual([
      {
        id: "0",
        paragraph: 1,
        quote: "sensor",
        author: "Reviewer",
        date: "2026-10-29T12:00:00Z",
        text: "Say controller.",
        resolved: true,
        replies: [{ author: "Author", date: "2026-10-29T12:00:00Z", text: "Done." }],
      },
      {
        id: "2",
        paragraph: 2,
        lastParagraph: 3,
        quote: "Spans\ntwo",
        author: "Reviewer",
        date: "2026-10-29T12:00:00Z",
        text: "Merge these.",
      },
    ]);
  });

  it("reports a comment whose body isn't there", () => {
    const read = readDocumentWithComments({ documentXml });
    expect(toCommentedSnapshot(read).commentWarnings).toEqual(read.warnings);
  });

  it("leaves a document without comments as the plain snapshot", () => {
    const plain = document(p("One") + p("Two"));
    expect(toCommentedSnapshot(readDocumentWithComments({ documentXml: plain }))).toEqual(
      toLiveDocumentSnapshot(readDocumentParagraphs(plain))
    );
  });
});

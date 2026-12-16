import { describe, expect, it } from "vitest";
import { parseFlatOpcParts } from "../DocxToJson";
import { replaceFlatOpcPart } from "../flatOpc";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const document = (text: string) =>
  `<w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`;
const packageOf = (documentXml: string) =>
  `<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage">` +
  `<pkg:part pkg:name="/word/styles.xml"><pkg:xmlData><w:styles xmlns:w="${W}"/></pkg:xmlData></pkg:part>` +
  `<pkg:part pkg:name="/word/document.xml" pkg:contentType="x"><pkg:xmlData>${documentXml}</pkg:xmlData></pkg:part>` +
  `</pkg:package>`;

describe("replaceFlatOpcPart", () => {
  it("puts the part back where parseFlatOpcParts read it, keeping every other byte", () => {
    const flatOpc = packageOf(document("before"));
    const updated = replaceFlatOpcPart(flatOpc, "word/document.xml", document("after"));
    expect(updated).toBe(packageOf(document("after")));
    expect(parseFlatOpcParts(updated).documentXml).toBe(document("after"));
  });

  it("preserves CRLF offsets before and inside the document part", () => {
    const before = document("before").replace("<w:body>", "<w:body>\r\n");
    const after = before.replace(">before<", ">after<");
    const flatOpc = packageOf(before).replace("</pkg:part>", "</pkg:part>\r\n");

    expect(parseFlatOpcParts(flatOpc).documentXml).toBe(before);
    const updated = replaceFlatOpcPart(flatOpc, "word/document.xml", after);
    expect(updated).toBe(flatOpc.replace(before, after));
    expect(parseFlatOpcParts(updated).documentXml).toBe(after);
  });

  it("finds the part with or without a leading slash", () => {
    const flatOpc = packageOf(document("a"));
    expect(replaceFlatOpcPart(flatOpc, "/word/document.xml", document("b"))).toContain(">b<");
  });

  it("refuses a part the package doesn't have", () => {
    expect(() => replaceFlatOpcPart(packageOf(document("a")), "word/numbering.xml", "")).toThrow(
      "no XML part word/numbering.xml"
    );
  });

  it("is not fooled by a document that contains the same XML twice", () => {
    // The old splice searched for the part's text, so the first copy could be the one replaced.
    const flatOpc = packageOf(document("same"));
    const styles = `<w:styles xmlns:w="${W}"/>`;
    const updated = replaceFlatOpcPart(flatOpc, "word/styles.xml", `${styles}<!--x-->`);
    expect(parseFlatOpcParts(updated).documentXml).toBe(document("same"));
    expect(updated).toContain(`${styles}<!--x--></pkg:xmlData>`);
  });
});

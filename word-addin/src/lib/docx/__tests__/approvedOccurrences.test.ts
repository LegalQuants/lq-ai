import { describe, expect, it } from "vitest";
import {
  type DocumentOperation,
  editDocumentXmlInOrder,
  missingDocumentEdits,
  readDocumentParagraphs,
  rebaseOperation,
  textsAfterEditsInOrder,
} from "../docxDocumentEdits";
import { asIsoTimestamp } from "../docxTypes";

const before = ["Buyer pays Buyer"];
const xml =
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
  "<w:body><w:p><w:r><w:t>Buyer pays Buyer</w:t></w:r></w:p></w:body></w:document>";
const write = (operations: DocumentOperation[]) =>
  editDocumentXmlInOrder(
    xml,
    operations,
    { author: "Me", date: asIsoTimestamp("2026-10-30T00:00:00Z"), ids: { next: 100 } },
    before
  );

const seller: DocumentOperation = {
  kind: "replace",
  paragraph: 0,
  find: "Buyer",
  replace: "Seller",
  occurrence: 1,
};
const agent: DocumentOperation = {
  kind: "replace",
  paragraph: 0,
  find: "Buyer",
  replace: "Agent",
  occurrence: 1,
};

describe("approved replacement occurrences", () => {
  it("never redirects a consumed first occurrence to the second Buyer", () => {
    const result = write([seller, agent]);
    expect(result.applied).toEqual([0]);
    expect(result.failed.map(({ position }) => position)).toEqual([1]);
    expect(result.texts).toEqual(["Seller pays Buyer"]);
    expect(readDocumentParagraphs(result.documentXml)[0].text).toBe("Seller pays Buyer");
  });

  it("uses the original occurrence across separate approvals", () => {
    expect(() => rebaseOperation(agent, [seller])).toThrow(/original document/);
    expect(() => rebaseOperation(agent, [seller], before)).toThrow(/has changed/);
    expect(rebaseOperation({ ...agent, occurrence: 2 }, [seller], before)).toEqual(agent);
  });

  it("rejects a second edit to a consumed occurrence and continues with a disjoint edit", () => {
    const second = { ...agent, occurrence: 2 };
    const rows = [seller, agent, second];
    const written = write(rows);

    expect(written.applied).toEqual([0, 2]);
    expect(written.failed.map(({ position }) => position)).toEqual([1]);
    expect(readDocumentParagraphs(written.documentXml).map(({ text }) => text)).toEqual([
      "Seller pays Agent",
    ]);
    expect(() => textsAfterEditsInOrder(before, rows)).toThrow(
      'Occurrence 1 of "Buyer" has changed.'
    );
    expect(textsAfterEditsInOrder(before, [seller, second])).toEqual(["Seller pays Agent"]);
    expect(missingDocumentEdits(before, written.texts, [seller, second])).toEqual([]);
  });

  it("follows the original match past a newly inserted identical word", () => {
    const rows: DocumentOperation[] = [
      { kind: "insertParagraph", after: -1, text: "Heading" },
      { kind: "replace", paragraph: 0, find: "pays", replace: "pays Buyer" },
      { ...agent, occurrence: 2 },
    ];
    const result = write(rows);
    expect(result.failed).toEqual([]);
    expect(result.texts).toEqual(["Heading", "Buyer pays Buyer Agent"]);
    expect(missingDocumentEdits(before, result.texts, rows)).toEqual([]);
  });

  it("keeps replace-all on surviving original matches", () => {
    const rows: DocumentOperation[] = [
      { kind: "replace", paragraph: 0, find: "pays", replace: "pays Buyer" },
      { ...agent, occurrence: undefined },
    ];
    const written = write(rows);

    expect(written.applied).toEqual([0, 1]);
    expect(written.failed).toEqual([]);
    expect(readDocumentParagraphs(written.documentXml).map(({ text }) => text)).toEqual([
      "Agent pays Buyer Agent",
    ]);
    expect(textsAfterEditsInOrder(before, rows)).toEqual(["Agent pays Buyer Agent"]);
  });
});

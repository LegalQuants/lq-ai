import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { editActiveWordBody, editActiveWordDocumentInOrder } from "../WordDocx";

// editActiveWordBody against a fake Word.run: one read of the body, one write, tracking off for
// the write and put back afterwards, also when the write fails.

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const documentXml = (text: string) =>
  `<w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`;
const packageOf = (xml: string) =>
  `<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage">` +
  `<pkg:part pkg:name="/word/document.xml"><pkg:xmlData>${xml}</pkg:xmlData></pkg:part>` +
  `</pkg:package>`;

type Fake = {
  modes: string[];
  written: string[];
  failWrite: boolean;
};

let fake: Fake;

const stubWord = (flatOpc: string) => {
  const document = {
    changeTrackingMode: "TrackAll",
    load: vi.fn(),
    body: {
      getOoxml: () => ({ value: flatOpc }),
      insertOoxml: (xml: string) => {
        if (fake.failWrite) throw new Error("Word refused the XML.");
        fake.written.push(xml);
      },
    },
  };
  const context = {
    document: new Proxy(document, {
      set(target, key, value) {
        if (key === "changeTrackingMode") fake.modes.push(value);
        return Reflect.set(target, key, value);
      },
    }),
    sync: vi.fn(async () => undefined),
  };
  vi.stubGlobal("Word", {
    run: async (callback: (c: typeof context) => Promise<unknown>) => callback(context),
    ChangeTrackingMode: { off: "Off" },
    InsertLocation: { replace: "Replace" },
  });
  return context;
};

beforeEach(() => {
  fake = { modes: [], written: [], failWrite: false };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("editActiveWordBody", () => {
  it("writes the edited document.xml back into the package with tracking off, then restores it", async () => {
    stubWord(packageOf(documentXml("before")));
    const wrote = await editActiveWordBody("Ana", () => documentXml("after"));
    expect(wrote).toBe(true);
    expect(fake.written).toEqual([packageOf(documentXml("after"))]);
    expect(fake.modes).toEqual(["Off", "TrackAll"]);
  });

  it("gives the edit a revision by the author, or the default when the author is blank", async () => {
    stubWord(packageOf(documentXml("x")));
    const authors: string[] = [];
    await editActiveWordBody("  ", (_parts, revision) => {
      authors.push(revision.author);
      expect(revision.date).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      return undefined;
    });
    expect(authors).toEqual(["LQ.AI"]);
  });

  it("writes nothing when the edit returns nothing or the same XML", async () => {
    stubWord(packageOf(documentXml("same")));
    expect(await editActiveWordBody("Ana", () => undefined)).toBe(false);
    expect(await editActiveWordBody("Ana", ({ documentXml }) => documentXml)).toBe(false);
    expect(fake.written).toEqual([]);
    expect(fake.modes).toEqual([]);
  });

  it("puts the tracking mode back when the write fails", async () => {
    stubWord(packageOf(documentXml("before")));
    fake.failWrite = true;
    await expect(editActiveWordBody("Ana", () => documentXml("after"))).rejects.toThrow(
      "Word refused the XML."
    );
    expect(fake.modes).toEqual(["Off", "TrackAll"]);
  });
});

describe("editActiveWordDocumentInOrder", () => {
  it.each([2, 3])("reports uncertainty on sync %i after queueing a write", async (step) => {
    const context = stubWord(packageOf(documentXml("before")));
    for (let i = 1; i < step; i++) context.sync.mockResolvedValueOnce(undefined);
    context.sync.mockRejectedValueOnce(new Error("sync failed"));
    const result = await editActiveWordDocumentInOrder(
      [{ kind: "rewrite", paragraph: 0, text: "after" }],
      "Ana",
      ["before"]
    );
    expect(result).toMatchObject({ uncertain: true, originalMode: "TrackAll", applied: [0] });
    expect(fake.written).toHaveLength(1);
    expect(fake.modes).toEqual(["Off", "TrackAll"]);
  });
  it("makes overlapping rows in one write and reports the one it couldn't make", async () => {
    const text = "Teh agrement ends when the agrement is terminated.";
    stubWord(packageOf(documentXml(text)));
    const result = await editActiveWordDocumentInOrder(
      [
        { kind: "replace", paragraph: 0, find: "the agrement is terminated", replace: "it ends" },
        { kind: "replace", paragraph: 0, find: "agrement", replace: "agreement" },
        { kind: "replace", paragraph: 0, find: "absent", replace: "x" },
      ],
      "Ana",
      [text]
    );
    expect(result.wrote).toBe(true);
    expect(result.applied).toEqual([0, 1]);
    expect(result.failed).toEqual([{ position: 2, reason: '"absent" is not in paragraph 0.' }]);
    expect(result.texts).toEqual(["Teh agreement ends when it ends."]);
    expect(fake.written).toHaveLength(1);
    expect(fake.written[0]).toContain('w:author="Ana"');
  });

  it("writes nothing when no row can be made", async () => {
    stubWord(packageOf(documentXml("Unrelated.")));
    const result = await editActiveWordDocumentInOrder(
      [{ kind: "replace", paragraph: 0, find: "absent", replace: "x" }],
      "Ana",
      ["Unrelated."]
    );
    expect(result.wrote).toBe(false);
    expect(fake.written).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import {
  checkFiles,
  DEFAULT_MAX_FILE_SIZE,
  DEFAULT_MAX_FILES,
  describePolicy,
  matchesAccept,
} from "@/lib/chat/attachments";

const file = (name: string, type = "", size = 100) => ({ name, type, size }) as unknown as File;

describe("matchesAccept", () => {
  it("accepts anything when no rules are given", () => {
    expect(matchesAccept({ name: "a.bin", type: "" })).toBe(true);
    expect(matchesAccept({ name: "a.bin", type: "" }, [])).toBe(true);
  });

  it("matches an exact MIME type", () => {
    expect(matchesAccept({ name: "a.pdf", type: "application/pdf" }, ["application/pdf"])).toBe(
      true
    );
    expect(matchesAccept({ name: "a.txt", type: "text/plain" }, ["application/pdf"])).toBe(false);
  });

  it("matches a type prefix", () => {
    expect(matchesAccept({ name: "a.png", type: "image/png" }, ["image/*"])).toBe(true);
    expect(matchesAccept({ name: "a.pdf", type: "application/pdf" }, ["image/*"])).toBe(false);
  });

  it("matches an extension, ignoring case, even when the browser gives no type", () => {
    expect(matchesAccept({ name: "Draft.DOCX", type: "" }, [".docx"])).toBe(true);
    expect(matchesAccept({ name: "draft.doc", type: "" }, [".docx"])).toBe(false);
  });

  it("takes a match on any one rule", () => {
    expect(matchesAccept({ name: "a.md", type: "" }, ["application/pdf", ".md"])).toBe(true);
  });
});

describe("checkFiles", () => {
  it("accepts a good batch", () => {
    const result = checkFiles([file("a.txt", "text/plain"), file("b.txt", "text/plain")], {}, 0);
    expect(result.accepted).toHaveLength(2);
    expect(result.problems).toEqual([]);
  });

  it("refuses an empty file, which is also how a dropped folder arrives", () => {
    const result = checkFiles([file("folder", "", 0)], {}, 0);
    expect(result.accepted).toEqual([]);
    expect(result.problems[0]).toContain("folder");
  });

  it("refuses a type that isn't accepted and says which are", () => {
    const result = checkFiles(
      [file("a.exe", "application/x-msdownload")],
      { accept: [".pdf", ".docx"] },
      0
    );
    expect(result.accepted).toEqual([]);
    expect(result.problems[0]).toContain(".pdf, .docx");
  });

  it("refuses a file over the size limit", () => {
    const result = checkFiles(
      [file("big.pdf", "application/pdf", 3 * 1024 * 1024)],
      { maxSize: 2 * 1024 * 1024 },
      0
    );
    expect(result.accepted).toEqual([]);
    expect(result.problems[0]).toContain("3 MB");
    expect(result.problems[0]).toContain("2 MB");
  });

  it("uses the default limits when none are given", () => {
    const tooBig = file("x.bin", "", DEFAULT_MAX_FILE_SIZE + 1);
    expect(checkFiles([tooBig], {}, 0).accepted).toEqual([]);
    const many = Array.from({ length: DEFAULT_MAX_FILES + 1 }, (_, i) =>
      file(`f${i}.txt`, "text/plain")
    );
    expect(checkFiles(many, {}, 0).accepted).toHaveLength(DEFAULT_MAX_FILES);
  });

  it("counts files already in the chat toward the limit", () => {
    const result = checkFiles(
      [file("a.txt", "text/plain"), file("b.txt", "text/plain")],
      { maxFiles: 3 },
      2
    );
    expect(result.accepted.map((f) => f.name)).toEqual(["a.txt"]);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain("b.txt");
  });

  it("keeps the good files from a mixed batch and reports each bad one", () => {
    const result = checkFiles(
      [
        file("ok.pdf", "application/pdf"),
        file("no.exe", "application/x-msdownload"),
        file("empty.pdf", "application/pdf", 0),
      ],
      { accept: [".pdf"] },
      0
    );
    expect(result.accepted.map((f) => f.name)).toEqual(["ok.pdf"]);
    expect(result.problems).toHaveLength(2);
  });
});

describe("describePolicy", () => {
  it("says what is accepted and how big", () => {
    expect(describePolicy({ accept: [".pdf"], maxSize: 5 * 1024 * 1024 })).toBe(
      ".pdf, up to 5 MB each"
    );
    expect(describePolicy({})).toBe("any file type, up to 20 MB each");
  });
});

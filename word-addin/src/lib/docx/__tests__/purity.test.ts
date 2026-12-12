/* eslint-env node */
import { readdirSync, readFileSync } from "fs";
import { join, relative } from "path";
import { describe, expect, it } from "vitest";

// The redline library (src/lib/docx/) and the model document built on it
// (src/lib/liveDocument/) are pure: no UI, no store, no network, no Office.js. They run in
// Node and the browser, and only the Word adapter (src/word/) talks to Word. This test
// reads every module in both and fails on an import outside them, other than the XML
// parser, or on a call to Word, Office or fetch, so the rule doesn't depend on review alone.

const DIRECTORIES = [join(__dirname, ".."), join(__dirname, "../../liveDocument")];

const ALLOWED_IMPORTS = [/^\.\/[\w.]+$/, /^\.\.\/docx\/[\w.]+$/, /^fast-xml-parser$/];

const FORBIDDEN_GLOBALS = [/\bWord\./, /\bOffice\./, /\bfetch\(/];

const importsOf = (source: string) =>
  [...source.matchAll(/(?:import|export)[^"']*?from\s+["']([^"']+)["']/g)].map((match) => match[1]);

describe("redline library purity", () => {
  const files = DIRECTORIES.flatMap((directory) =>
    readdirSync(directory)
      .filter((name) => /\.tsx?$/.test(name))
      .map((name) => join(directory, name))
  );

  it("finds the library's modules", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it("has no .tsx files", () => {
    expect(files.filter((file) => file.endsWith(".tsx"))).toEqual([]);
  });

  it("imports only its own modules and the XML parser, and never calls Word, Office or fetch", () => {
    const problems = files.flatMap((file) => {
      const source = readFileSync(file, "utf8");
      const name = relative(join(__dirname, "../.."), file);
      const imports = importsOf(source)
        .filter((specifier) => !ALLOWED_IMPORTS.some((pattern) => pattern.test(specifier)))
        .map((specifier) => `${name} imports ${specifier}`);
      const globals = FORBIDDEN_GLOBALS.filter((pattern) => pattern.test(source)).map(
        (pattern) => `${name} uses ${pattern.source}`
      );
      return [...imports, ...globals];
    });
    expect(problems).toEqual([]);
  });
});

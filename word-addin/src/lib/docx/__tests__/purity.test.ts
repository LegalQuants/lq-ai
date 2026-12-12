/* eslint-env node */
import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";

// The redline library is pure: no UI, no store, no network, no Office.js. It runs in Node
// and the browser, and only the Word adapter (src/word/) talks to Word. This test reads
// every module in the library and fails on an import outside it, other than the XML
// parser, or on a call to Word, Office or fetch, so the rule doesn't depend on review alone.

const LIB = join(__dirname, "..");

const ALLOWED_IMPORTS = [/^\.\/[\w.]+$/, /^fast-xml-parser$/];

const FORBIDDEN_GLOBALS = [/\bWord\./, /\bOffice\./, /\bfetch\(/];

const importsOf = (source: string) =>
  [...source.matchAll(/(?:import|export)[^"']*?from\s+["']([^"']+)["']/g)].map((match) => match[1]);

describe("redline library purity", () => {
  const files = readdirSync(LIB).filter((name) => /\.tsx?$/.test(name));

  it("finds the library's modules", () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it("has no .tsx files", () => {
    expect(files.filter((name) => name.endsWith(".tsx"))).toEqual([]);
  });

  it("imports only its own modules and the XML parser, and never calls Word, Office or fetch", () => {
    const problems = files.flatMap((name) => {
      const source = readFileSync(join(LIB, name), "utf8");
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

/* eslint-env node */
import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";
import { describe, expect, it } from "vitest";

// src/lib/ is shared, pure code (AGENTS.md): no React, no UI, no store, no network, no
// Office.js. This test reads every module under it and fails on an import or a global that
// breaks the rule, so the rule doesn't depend on review alone.

const LIB = join(__dirname, "..");

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "__tests__" ? [] : sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });

const FORBIDDEN_IMPORTS = [
  /^react($|\/|-dom)/,
  /^@mantine\//,
  /^@tabler\//,
  /^@tiptap\//,
  /^jotai/,
  /^@\/(components|features|services|taskpane|auth|word|commands|generated|hooks)(\/|$)/,
  /^@\/(store|actions)$/,
];

const FORBIDDEN_GLOBALS = [/\bWord\.run\b/, /\bOffice\./, /\bfetch\(/];

const importsOf = (source: string) =>
  [...source.matchAll(/(?:import|export)[^"']*?from\s+["']([^"']+)["']/g)].map((match) => match[1]);

describe("src/lib purity", () => {
  const files = sourceFiles(LIB);

  it("finds the library's modules", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it("has no .tsx files", () => {
    expect(
      files.filter((file) => file.endsWith(".tsx")).map((file) => relative(LIB, file))
    ).toEqual([]);
  });

  it("imports nothing from React, the UI, the store, the network or Office.js", () => {
    const problems = files.flatMap((file) => {
      const source = readFileSync(file, "utf8");
      const name = relative(LIB, file);
      const imports = importsOf(source)
        .filter((specifier) => FORBIDDEN_IMPORTS.some((pattern) => pattern.test(specifier)))
        .map((specifier) => `${name} imports ${specifier}`);
      const globals = FORBIDDEN_GLOBALS.filter((pattern) => pattern.test(source)).map(
        (pattern) => `${name} uses ${pattern.source}`
      );
      return [...imports, ...globals];
    });
    expect(problems).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import {
  describeMissingInputs,
  enumOptions,
  flattenSkillInputs,
  isFormInput,
  needsUserInput,
  resolveSkillInputs,
  type SkillInputDef,
} from "@/lib/skillInputs";

const document: SkillInputDef = { name: "document", type: "document", required: true };
const party: SkillInputDef = { name: "party", type: "text", required: true };
const tone: SkillInputDef = { name: "tone", type: "enum", enum: ["firm", "soft"], default: "firm" };

describe("flattenSkillInputs", () => {
  it("lists required inputs first and keeps the first of a repeated name", () => {
    expect(
      flattenSkillInputs({
        name: "s",
        required: [{ name: "a" }],
        optional: [{ name: "b" }, { name: "a" }],
      })
    ).toEqual([
      { name: "a", required: true },
      { name: "b", required: false },
    ]);
  });

  it("copes with a skill that declares no inputs", () => {
    expect(flattenSkillInputs({ name: "s" })).toEqual([]);
  });
});

describe("enumOptions and isFormInput", () => {
  it("reads enum options from either name", () => {
    expect(enumOptions(tone)).toEqual(["firm", "soft"]);
    expect(enumOptions({ name: "x", type: "enum", values: ["a"] })).toEqual(["a"]);
    expect(enumOptions(party)).toEqual([]);
  });

  it("hides optional structured inputs only", () => {
    expect(isFormInput({ name: "h", type: "structured" })).toBe(false);
    expect(isFormInput({ name: "h", type: "structured", required: true })).toBe(true);
  });

  it("needs the user only for required inputs the add-in can't fill", () => {
    expect(needsUserInput(party)).toBe(true);
    expect(needsUserInput(document)).toBe(false);
    expect(needsUserInput({ name: "document", required: true })).toBe(false);
    expect(needsUserInput({ ...document, type: null })).toBe(false);
    expect(needsUserInput({ ...document, type: "text" })).toBe(true);
    expect(needsUserInput({ name: "b", type: "boolean", required: true })).toBe(false);
  });
});

describe("resolveSkillInputs", () => {
  const defs = { review: [document, party, tone] };

  it("binds the defaults, leaves the document input to the server, and reports what is missing", () => {
    expect(resolveSkillInputs(["review"], defs, {})).toEqual({
      skillInputs: { review: { tone: "firm" } },
      missing: [{ skill: "review", inputs: [party] }],
    });
  });

  it("uses what the user entered and drops blank values", () => {
    const resolved = resolveSkillInputs(["review"], defs, {
      review: { party: "Acme", document: "  ", tone: "soft" },
    });
    expect(resolved.missing).toEqual([]);
    expect(resolved.skillInputs).toEqual({
      review: { party: "Acme", tone: "soft" },
    });
  });

  it("doesn't bring back a default the user cleared", () => {
    const resolved = resolveSkillInputs(["review"], defs, { review: { party: "A", tone: "" } });
    expect(resolved.skillInputs?.review).not.toHaveProperty("tone");
  });

  it("sends nothing for skills without inputs", () => {
    expect(resolveSkillInputs(["plain"], {}, {})).toEqual({ skillInputs: undefined, missing: [] });
  });

  it("describes what is missing by the skill's title", () => {
    expect(
      describeMissingInputs([{ skill: "review", inputs: [party] }], () => "Contract review")
    ).toBe("Contract review needs party. Click the skill to fill them in.");
  });
});

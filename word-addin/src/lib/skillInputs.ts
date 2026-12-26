//* Skill inputs in the add-in: what a skill asks for (GET /skills/{name}/inputs), which of
// its inputs the user fills in, and what goes to the backend with a message. Ported from the
// web app's web/src/lib/lq-ai/chat/skillInputs.ts, with one difference: the add-in has no
// attached files, so a required document input left empty is not missing. The
// document-edits endpoint binds it to the open Word document, which every request carries.

/** One declared input, as GET /skills/{name}/inputs returns it. */
export type SkillInputDef = {
  name: string;
  /** text, enum, boolean, integer, structured, document or file; free-form in the corpus. */
  type?: string | null;
  required?: boolean;
  description?: string | null;
  enum?: string[] | null;
  /** The authoring guide's name for `enum`; the backend passes it through. */
  values?: string[] | null;
  default?: unknown;
};

/** GET /skills/{name}/inputs. */
export type SkillInputs = {
  name: string;
  required?: SkillInputDef[];
  optional?: SkillInputDef[];
};

/** What the user has typed, per skill, per input. */
export type SkillInputValues = Record<string, Record<string, unknown>>;

/**
 * The inputs as the form lists them: required first, then optional, each with its
 * `required` flag. A name declared twice keeps its first entry.
 */
export const flattenSkillInputs = (inputs: SkillInputs): SkillInputDef[] => {
  const seen = new Set<string>();
  return [
    ...(inputs.required ?? []).map((def) => ({ ...def, required: true })),
    ...(inputs.optional ?? []).map((def) => ({ ...def, required: false })),
  ].filter((def) => {
    if (seen.has(def.name)) return false;
    seen.add(def.name);
    return true;
  });
};

/** A document-typed input, which the open document can fill. */
export const isDocumentInput = (def: SkillInputDef) =>
  def.type === "document" || def.type === "file" || (def.type == null && def.name === "document");

/** The options of an enum input. */
export const enumOptions = (def: SkillInputDef): string[] =>
  def.type === "enum" ? (def.enum ?? def.values ?? []).map(String) : [];

/**
 * Whether the form shows this input. An optional `structured` input is filled by the app,
 * not typed by a person; a required one still shows, so the user is never stuck.
 */
export const isFormInput = (def: SkillInputDef) =>
  def.type !== "structured" || def.required === true;

const isBlank = (value: unknown) =>
  value === undefined ||
  value === null ||
  (typeof value === "string" && value.trim() === "") ||
  (typeof value === "number" && Number.isNaN(value));

/** The inputs a person has to supply before the skill can run. */
export const needsUserInput = (def: SkillInputDef) =>
  def.required === true && !isDocumentInput(def) && def.type !== "boolean";

export type ResolvedSkillInputs = {
  /** The `skillInputs` payload; undefined when there is nothing to send. */
  skillInputs: SkillInputValues | undefined;
  /** Required inputs with no value, per skill, in the order the skills were added. */
  missing: { skill: string; inputs: SkillInputDef[] }[];
};

/**
 * The `skillInputs` for a send, and what is still missing. Per input: the value the user
 * entered; else, if they never touched the field, its default; else, for a required
 * checkbox, false. A required document input left empty is left out: the server binds it
 * to the open document. Blank values are dropped: the gateway treats "" as missing.
 */
export const resolveSkillInputs = (
  skills: ReadonlyArray<string>,
  defs: Record<string, SkillInputDef[] | undefined>,
  values: SkillInputValues
): ResolvedSkillInputs => {
  const skillInputs: SkillInputValues = {};
  const missing: ResolvedSkillInputs["missing"] = [];
  for (const skill of skills) {
    const entered = values[skill] ?? {};
    const bound: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(entered)) if (!isBlank(value)) bound[key] = value;
    const stillMissing: SkillInputDef[] = [];
    for (const def of defs[skill] ?? []) {
      if (def.name in bound) continue;
      // A field the user emptied stays empty: the default mustn't come back behind them.
      const untouched = !(def.name in entered);
      if (untouched && !isBlank(def.default)) bound[def.name] = def.default;
      else if (def.required && isDocumentInput(def)) continue;
      else if (def.required && def.type === "boolean") bound[def.name] = false;
      else if (def.required) stillMissing.push(def);
    }
    if (Object.keys(bound).length) skillInputs[skill] = bound;
    if (stillMissing.length) missing.push({ skill, inputs: stillMissing });
  }
  return { skillInputs: Object.keys(skillInputs).length ? skillInputs : undefined, missing };
};

/** The message for a send blocked by missing inputs. */
export const describeMissingInputs = (
  missing: ResolvedSkillInputs["missing"],
  titleOf: (skill: string) => string = (skill) => skill
) =>
  missing
    .map(({ skill, inputs }) => `${titleOf(skill)} needs ${inputs.map((d) => d.name).join(", ")}`)
    .join("; ") + ". Click the skill to fill them in.";

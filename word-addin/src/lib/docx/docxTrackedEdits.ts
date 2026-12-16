import { type IsoTimestamp, isIsoTimestamp } from "./docxTypes";
import { documentToJsonFXP } from "./DocxToJson";
import type { JxmlParagraph, JxmlRun } from "./docxTypes";
import {
  attribute,
  escapeXml,
  isWord,
  parseXmlElements,
  WORD_NS,
  type XmlElement,
} from "./docxXml";

//* Edits a paragraph read with `includeRawXml`, addressing it by offsets in `paragraph.text`.
// Each character of the text is mapped back to the Word run and run child it came from. Only
// the runs an edit touches are rewritten; everything else in the paragraph (other runs,
// bookmarks, comment ranges, hyperlink wrappers, other authors' revisions) is kept byte for
// byte. The result is read back with the reader and must give the expected text.

/** Replace `paragraph.text.slice(start, end)` with `insert`. */
export type TextEdit = { start: number; end: number; insert: string };
/** Shared counter for new `w:id`s; start it with `createRevisionIds`. */
export type RevisionIds = { next: number };
export type TrackedRevision = { author: string; date: IsoTimestamp; ids: RevisionIds };

/* #region Edit ranges */

// Placeholders, whitespace and each punctuation mark are tokens of their own, so a word diff
// never fuses a placeholder with the word beside it, never loses leading whitespace, and
// changes "claim 1," to "claim 2," without touching the comma.
const TOKEN_RE = /<jxon:[a-z]+>|\s+|[\p{L}\p{N}_]+|\S/gu;
const tokenize = (text: string) => text.match(TOKEN_RE) ?? [];

// A placeholder stands for an object that is already there; inserted, it would be written as
// literal text. Objects can be kept where they are, never added or copied.
const PLACEHOLDER_RE = /<jxon:[a-z]+>/;
const refusePlaceholder = (insert: string) => {
  const placeholder = insert.match(PLACEHOLDER_RE)?.[0];
  if (placeholder)
    throw new Error(
      `Inserted text contains ${placeholder}, which stands for an object; objects can't be added.`
    );
};
const MAX_DIFF_CELLS = 4_000_000;

type DiffOp = "match" | "remove" | "add";

const diffOps = (a: string[], b: string[]): DiffOp[] => {
  if (a.length * b.length > MAX_DIFF_CELLS)
    return [...a.map((): DiffOp => "remove"), ...b.map((): DiffOp => "add")];
  const width = b.length + 1;
  const table = new Int32Array((a.length + 1) * width);
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      table[i * width + j] =
        a[i - 1] === b[j - 1]
          ? table[(i - 1) * width + j - 1] + 1
          : Math.max(table[(i - 1) * width + j], table[i * width + j - 1]);
  const ops: DiffOp[] = [];
  let i = a.length;
  let j = b.length;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1]) {
      ops.push("match");
      i--;
      j--;
    } else if (j > 0 && (i === 0 || table[i * width + j - 1] >= table[(i - 1) * width + j])) {
      ops.push("add");
      j--;
    } else {
      ops.push("remove");
      i--;
    }
  }
  return ops.reverse();
};

/**
 * Word-level edits that turn `textV1` into `textV2`, exact to the character. Edits separated
 * only by whitespace are joined, so "the red car" → "the blue truck" reads as one change.
 */
export const diffTextEdits = (textV1: string, textV2: string): TextEdit[] => {
  if (textV1 === textV2) return [];
  const a = tokenize(textV1);
  const b = tokenize(textV2);
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  )
    suffix++;
  const aMiddle = a.slice(prefix, a.length - suffix);
  const bMiddle = b.slice(prefix, b.length - suffix);
  const edits: TextEdit[] = [];
  let position = a.slice(0, prefix).join("").length;
  let pending: TextEdit | undefined;
  let ai = 0;
  let bi = 0;
  for (const op of diffOps(aMiddle, bMiddle)) {
    if (op === "match") {
      if (pending) edits.push(pending);
      pending = undefined;
      position += aMiddle[ai++].length;
      bi++;
      continue;
    }
    pending ??= { start: position, end: position, insert: "" };
    if (op === "remove") {
      position += aMiddle[ai].length;
      pending.end = position;
      ai++;
    } else pending.insert += bMiddle[bi++];
  }
  if (pending) edits.push(pending);
  return edits.reduce<TextEdit[]>((joined, edit) => {
    const previous = joined.at(-1);
    const gap = previous ? textV1.slice(previous.end, edit.start) : "";
    if (previous && gap && !gap.trim()) {
      previous.insert += gap + edit.insert;
      previous.end = edit.end;
    } else joined.push({ ...edit });
    return joined;
  }, []);
};

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `$$`, `$&`, `$1`…`$99` and `$<name>`, as in `String.replace`. */
const expandReplacement = (replace: string, match: RegExpMatchArray) =>
  replace.replace(/\$\$|\$&|\$<([^>]+)>|\$(\d{1,2})/g, (token, name, group) => {
    if (token === "$$") return "$";
    if (token === "$&") return match[0];
    if (name !== undefined) return match.groups?.[name] ?? "";
    return match[Number(group)] ?? "";
  });

/**
 * Edits for every match of `search` in `text`. A string search replaces literally; a RegExp
 * expands `$` references. Each match is diffed against its replacement, so only the words
 * that change are marked.
 */
export const findTextEdits = (
  text: string,
  search: string | RegExp,
  replace: string
): TextEdit[] => {
  if (search === "") return [];
  const pattern =
    typeof search === "string"
      ? new RegExp(escapeRegExp(search), "g")
      : new RegExp(search.source, search.flags.includes("g") ? search.flags : `${search.flags}g`);
  return [...text.matchAll(pattern)]
    .filter((match) => match[0].length > 0)
    .flatMap((match) => {
      const start = match.index ?? 0;
      const replacement = typeof search === "string" ? replace : expandReplacement(replace, match);
      return diffTextEdits(match[0], replacement).map((edit) => ({
        start: start + edit.start,
        end: start + edit.end,
        insert: edit.insert,
      }));
    });
};

/** Starts above every `w:id` in the given parts. Revision, comment and bookmark ids share one space. */
export const createRevisionIds = (...xmlParts: (string | undefined)[]): RevisionIds => {
  let max = 0;
  for (const xml of xmlParts)
    for (const match of xml?.matchAll(/\bw:id="(\d+)"/g) ?? [])
      max = Math.max(max, Number(match[1]));
  return { next: max + 1 };
};

/* #endregion */

/* #region Character map */

/** One child of a run: a UTF-16 unit of a `w:t`, a tab or break element, or a zero-width element kept as is. */
type Unit = { text: string; xml?: string };

type Context =
  | { kind: "plain" }
  | { kind: "insertion"; element: XmlElement; direct: boolean }
  | { kind: "move" };

type RunModel = {
  run: JxmlRun;
  element?: XmlElement;
  openTag: string;
  rPrXml: string;
  units: Unit[];
  unitOfChar: number[];
  context: Context;
  /** Why this run can't be rewritten; only an error if an edit touches it. */
  problem?: string;
};

type Slot = { model: RunModel; char: number } | { opaque: JxmlRun };

// Zero-width run children that can travel with the text around them.
const KEPT_CHILDREN = [
  "lastRenderedPageBreak",
  "noBreakHyphen",
  "softHyphen",
  "sym",
  "annotationRef",
];

const OPAQUE_NAMES: Partial<Record<JxmlRun["type"], string>> = {
  image: "an image",
  math: "an equation",
  field: "a field",
};
const describeOpaque = (run: JxmlRun) => OPAQUE_NAMES[run.type] ?? "an object";

const buildCharacterMap = (paragraph: JxmlParagraph, xml: string, base: number) => {
  const roots = parseXmlElements(xml, { w: WORD_NS });
  const root = roots[0];
  if (roots.length !== 1 || !isWord(root, "p")) throw new Error("Paragraph XML is not a w:p.");
  const parents = new Map<XmlElement, XmlElement>();
  const byStart = new Map<number, XmlElement>();
  const index = (node: XmlElement) => {
    byStart.set(node.start, node);
    // A simple field is one boundary. Never map a text edit to its cached result runs.
    if (isWord(node, "fldSimple")) return;
    for (const child of node.children) {
      parents.set(child, node);
      index(child);
    }
  };
  index(root);

  const contextAt = (parent: XmlElement | undefined): Context => {
    for (let node = parent; node && node !== root; node = parents.get(node)) {
      if (isWord(node, "ins")) return { kind: "insertion", element: node, direct: node === parent };
      if (isWord(node, "moveTo")) return { kind: "move" };
    }
    return { kind: "plain" };
  };

  const modelOf = (run: JxmlRun): RunModel => {
    const model: RunModel = {
      run,
      openTag: "<w:r>",
      rPrXml: "",
      units: [],
      unitOfChar: [],
      context: { kind: "plain" },
    };
    const element = run.source && byStart.get(run.source.start - base);
    if (!run.source || !element || !isWord(element, "r") || element.end !== run.source.end - base)
      return { ...model, problem: "its run was not found in the paragraph XML" };
    model.element = element;
    model.openTag = xml.slice(element.start, element.openEnd);
    model.context = contextAt(parents.get(element));
    for (const child of element.children) {
      const childXml = xml.slice(child.start, child.end);
      if (isWord(child, "rPr")) model.rPrXml = childXml;
      else if (isWord(child, "t"))
        for (let i = 0; i < child.text.length; i++) model.units.push({ text: child.text[i] });
      else if (isWord(child, "tab")) model.units.push({ text: "\t", xml: childXml });
      else if (isWord(child, "br") || isWord(child, "cr"))
        model.units.push({ text: "\n", xml: childXml });
      else if (KEPT_CHILDREN.some((local) => isWord(child, local)))
        model.units.push({ text: "", xml: childXml });
      else return { ...model, problem: `its run contains ${child.name}` };
    }
    model.units.forEach((unit, unitIndex) => {
      if (unit.text) model.unitOfChar.push(unitIndex);
    });
    if (model.units.map((unit) => unit.text).join("") !== run.text)
      return { ...model, problem: "its XML does not match the text that was read" };
    return model;
  };

  const slots: Slot[] = [];
  for (const run of paragraph.runs) {
    if (run.type === "deletion" || run.revision === "deletion") continue;
    if (run.offset !== undefined && run.offset !== slots.length)
      throw new Error("Paragraph runs are out of step with its text; reparse it.");
    if (run.type === "run" || run.type === "insertion") {
      const model = modelOf(run);
      for (let char = 0; char < run.text.length; char++) slots.push({ model, char });
    } else for (let char = 0; char < run.text.length; char++) slots.push({ opaque: run });
  }
  if (slots.length !== paragraph.text.length)
    throw new Error("Paragraph runs do not add up to its text; reparse it.");

  // A point beside an opaque object, outside any run, for an insertion with no text next to it.
  const pointBeside = (run: JxmlRun, after: boolean) => {
    const element = run.source && byStart.get(run.source.start - base);
    if (!run.source || !element)
      throw new Error(`Cannot locate ${describeOpaque(run)} to insert beside.`);
    let top = element;
    for (let node = parents.get(element); node && node !== root; node = parents.get(node))
      if (isWord(node, "r")) top = node;
    return {
      position: after ? Math.max(top.end, run.source.end - base) : top.start,
      context: contextAt(parents.get(top)),
    };
  };

  return { root, slots, pointBeside };
};

/* #endregion */

/* #region Writing */

const revisionAttributes = (revision: TrackedRevision) =>
  `w:id="${revision.ids.next++}" w:author="${escapeXml(revision.author)}" w:date="${revision.date}"`;

const textXml = (text: string, deleted: boolean) => {
  const tag = deleted ? "w:delText" : "w:t";
  return `<${tag} xml:space="preserve">${escapeXml(text)}</${tag}>`;
};

const unitsXml = (units: Unit[], deleted: boolean) => {
  let out = "";
  let text = "";
  for (const unit of units) {
    if (unit.xml === undefined) {
      text += unit.text;
      continue;
    }
    if (text) out += textXml(text, deleted);
    text = "";
    out += unit.xml;
  }
  return text ? out + textXml(text, deleted) : out;
};

const insertedContentXml = (text: string) =>
  text
    .split(/(\t|\n)/)
    .map((part) =>
      part === "\t" ? "<w:tab/>" : part === "\n" ? "<w:br/>" : part ? textXml(part, false) : ""
    )
    .join("");

// A formatting revision belongs to the original run, not to text inserted beside it.
const withoutFormattingRevision = (rPrXml: string) =>
  rPrXml.replace(/<w:rPrChange\b[^>]*\/>|<w:rPrChange\b[\s\S]*?<\/w:rPrChange>/g, "");

const ownsInsertion = (context: Context, revision: TrackedRevision | null) =>
  context.kind === "insertion" &&
  revision !== null &&
  attribute(context.element, "author") === revision.author;

const insertedXml = (
  text: string,
  rPrXml: string,
  context: Context,
  revision: TrackedRevision | null,
  xml: string
) => {
  const runXml = `<w:r>${withoutFormattingRevision(rPrXml)}${insertedContentXml(text)}</w:r>`;
  if (!revision || ownsInsertion(context, revision)) return runXml;
  if (context.kind === "move") throw new Error("Cannot insert text inside moved text.");
  const insertion = `<w:ins ${revisionAttributes(revision)}>${runXml}</w:ins>`;
  if (context.kind === "plain") return insertion;
  // w:ins can't nest, so another author's insertion is closed around ours and reopened
  // with a new id.
  if (!context.direct)
    throw new Error(
      "Cannot insert inside another author's insertion that wraps a hyperlink or control."
    );
  const openTag = xml.slice(context.element.start, context.element.openEnd);
  const reopened = openTag.replace(/(\sw:id=")[^"]*"/, `$1${revision.ids.next++}"`);
  return `</${context.element.name}>${insertion}${reopened}`;
};

type RunPlan = { model: RunModel; deleted: Set<number>; inserts: Map<number, string[]> };

const renderRun = (plan: RunPlan, revision: TrackedRevision | null, xml: string) => {
  const { model } = plan;
  const dropDeleted = !revision || ownsInsertion(model.context, revision);
  const pieces: string[] = [];
  let group: { deleted: boolean; units: Unit[] } | undefined;
  const flush = () => {
    if (group?.units.length) {
      const runXml = `${model.openTag}${model.rPrXml}${unitsXml(group.units, group.deleted)}</w:r>`;
      if (!group.deleted) pieces.push(runXml);
      else if (!dropDeleted && revision)
        pieces.push(`<w:del ${revisionAttributes(revision)}>${runXml}</w:del>`);
    }
    group = undefined;
  };
  for (let unitIndex = 0; unitIndex <= model.units.length; unitIndex++) {
    const texts = plan.inserts.get(unitIndex);
    if (texts) {
      flush();
      pieces.push(insertedXml(texts.join(""), model.rPrXml, model.context, revision, xml));
    }
    if (unitIndex === model.units.length) break;
    const unit = model.units[unitIndex];
    const deleted = unit.text ? plan.deleted.has(unitIndex) : (group?.deleted ?? false);
    if (group && group.deleted !== deleted) flush();
    group ??= { deleted, units: [] };
    group.units.push(unit);
  }
  flush();
  return pieces.join("");
};

const isSurrogateSplit = (text: string, position: number) =>
  position > 0 &&
  position < text.length &&
  /[\uD800-\uDBFF]/.test(text[position - 1]) &&
  /[\uDC00-\uDFFF]/.test(text[position]);

const applyToText = (text: string, edits: TextEdit[]) => {
  let out = "";
  let cursor = 0;
  for (const edit of edits) {
    out += text.slice(cursor, edit.start) + edit.insert;
    cursor = edit.end;
  }
  return out + text.slice(cursor);
};

const verifyReadBack = (paragraph: JxmlParagraph, xml: string, expected: string) => {
  parseXmlElements(xml, { w: WORD_NS });
  // Read back with the projection the paragraph was read with, so placeholders line up.
  const reread = documentToJsonFXP(
    `<w:document xmlns:w="${WORD_NS}"><w:body>${xml}</w:body></w:document>`,
    undefined,
    undefined,
    {
      includeRawXml: true,
      includeImages: paragraph.runs.some((run) => run.type === "image"),
      includeMathML: paragraph.runs.some((run) => run.type === "math"),
    }
  );
  if (reread.length !== 1 || reread[0].text !== expected)
    throw new Error("The edited paragraph does not read back as the expected text.");
};

/**
 * Apply edits to a paragraph and return its new XML. With a `revision` the edits are tracked
 * changes; with `null` they are plain writes. The paragraph must have been read with
 * `includeRawXml` (and paragraph XML, the default). Edits are offsets in `paragraph.text`
 * and must not overlap. Throws rather than guess when an edit would remove an image,
 * equation or field, split a surrogate pair, or touch a run it can't rewrite exactly.
 */
export const applyParagraphEdits = (
  paragraph: JxmlParagraph,
  edits: TextEdit[],
  revision: TrackedRevision | null
): string => {
  const { source, xml, text } = paragraph;
  if (!source || !xml)
    throw new Error("Read the paragraph with includeRawXml and includeParagraphXml to edit it.");
  if (revision && !isIsoTimestamp(revision.date))
    throw new Error(`Revision date is not an ISO timestamp: ${revision.date}`);
  const sorted = edits
    .filter((edit) => edit.start !== edit.end || edit.insert)
    .sort((a, b) => a.start - b.start);
  if (!sorted.length) return xml;
  sorted.forEach((edit, index) => {
    const valid =
      Number.isInteger(edit.start) &&
      Number.isInteger(edit.end) &&
      edit.start >= 0 &&
      edit.start <= edit.end &&
      edit.end <= text.length;
    if (!valid) throw new Error(`Edit ${edit.start}–${edit.end} is outside the paragraph text.`);
    refusePlaceholder(edit.insert);
    if (index > 0 && edit.start < sorted[index - 1].end)
      throw new Error(`Edit ${edit.start}–${edit.end} overlaps the previous edit.`);
    if (isSurrogateSplit(text, edit.start) || isSurrogateSplit(text, edit.end))
      throw new Error(`Edit ${edit.start}–${edit.end} splits a character.`);
  });

  const { root, slots, pointBeside } = buildCharacterMap(paragraph, xml, source.start);
  const plans = new Map<RunModel, RunPlan>();
  const planFor = (model: RunModel) => {
    if (model.problem) throw new Error(`Cannot edit "${model.run.text}": ${model.problem}.`);
    let plan = plans.get(model);
    if (!plan) {
      plan = { model, deleted: new Set(), inserts: new Map() };
      plans.set(model, plan);
    }
    return plan;
  };
  const addInsert = (plan: RunPlan, unitIndex: number, insert: string) =>
    plan.inserts.set(unitIndex, [...(plan.inserts.get(unitIndex) ?? []), insert]);
  const points: { position: number; context: Context; insert: string }[] = [];

  for (const edit of sorted) {
    for (let char = edit.start; char < edit.end; char++) {
      const slot = slots[char];
      if ("opaque" in slot)
        throw new Error(
          `Edit ${edit.start}–${edit.end} would remove ${describeOpaque(slot.opaque)}.`
        );
      planFor(slot.model).deleted.add(slot.model.unitOfChar[slot.char]);
    }
    if (!edit.insert) continue;
    // Insert after the replaced text (Word shows the deletion first), taking the formatting of
    // the text before the insertion point, or after it at the start of a paragraph.
    const before = slots[edit.end - 1];
    const after = slots[edit.end];
    if (edit.end > 0 && before && "model" in before)
      addInsert(planFor(before.model), before.model.unitOfChar[before.char] + 1, edit.insert);
    else if (after && "model" in after)
      addInsert(planFor(after.model), after.model.unitOfChar[after.char], edit.insert);
    else if (before && "opaque" in before)
      points.push({ ...pointBeside(before.opaque, true), insert: edit.insert });
    else if (after && "opaque" in after)
      points.push({ ...pointBeside(after.opaque, false), insert: edit.insert });
    else {
      // An empty paragraph: write before </w:p>, expanding <w:p/> if need be.
      const selfClosing = root.openEnd === root.end;
      const position = selfClosing ? root.end : root.end - `</${root.name}>`.length;
      points.push({ position, context: { kind: "plain" }, insert: edit.insert });
    }
  }

  // Patches are applied from the end of the paragraph back, so earlier positions stay valid.
  // At one position, a rewritten run goes before an insertion point, and insertion points
  // keep the order of their edits.
  const patches = [
    ...[...plans.values()].map((plan, order) => ({
      start: plan.model.element?.start ?? 0,
      end: plan.model.element?.end ?? 0,
      xml: renderRun(plan, revision, xml),
      order,
    })),
    ...points.map((point, order) => ({
      start: point.position,
      end: point.position,
      xml: insertedXml(point.insert, "", point.context, revision, xml),
      order,
    })),
  ].sort((a, b) => b.start - a.start || b.end - a.end || b.order - a.order);
  let xmlV2 = xml;
  for (const patch of patches)
    xmlV2 = xmlV2.slice(0, patch.start) + patch.xml + xmlV2.slice(patch.end);
  if (root.openEnd === root.end && points.length) {
    // The insertion landed after "/>"; reopen the paragraph around it.
    const openTag = xml.slice(root.start, root.end).replace(/\s*\/>$/, ">");
    xmlV2 = `${openTag}${xmlV2.slice(root.end)}</${root.name}>`;
  }
  verifyReadBack(paragraph, xmlV2, applyToText(text, sorted));
  return xmlV2;
};

/* #endregion */

/* #region Whole paragraphs */

const expandSelfClosing = (xml: string, element: XmlElement) =>
  element.openEnd === element.end
    ? `${xml.slice(element.start, element.end).replace(/\s*\/>$/, ">")}</${element.name}>`
    : xml.slice(element.start, element.end);

// Marks the paragraph mark itself as inserted or deleted (w:pPr/w:rPr/w:ins or w:del). The
// revision marks come first in that rPr, and the rPr comes before any sectPr or pPrChange.
const markParagraph = (paragraphXml: string, markXml: string) => {
  const root = parseXmlElements(paragraphXml, { w: WORD_NS })[0];
  const splice = (start: number, end: number, xml: string) =>
    paragraphXml.slice(0, start) + xml + paragraphXml.slice(end);
  const pPr = root.children.find((child) => isWord(child, "pPr"));
  if (!pPr) {
    const pPrXml = `<w:pPr><w:rPr>${markXml}</w:rPr></w:pPr>`;
    if (root.openEnd !== root.end) return splice(root.openEnd, root.openEnd, pPrXml);
    const expanded = expandSelfClosing(paragraphXml, root);
    const at = expanded.length - `</${root.name}>`.length;
    return splice(root.start, root.end, expanded.slice(0, at) + pPrXml + expanded.slice(at));
  }
  const rPr = pPr.children.find((child) => isWord(child, "rPr"));
  if (rPr)
    return rPr.openEnd === rPr.end
      ? splice(rPr.start, rPr.end, `<w:rPr>${markXml}</w:rPr>`)
      : splice(rPr.openEnd, rPr.openEnd, markXml);
  if (pPr.openEnd === pPr.end)
    return splice(pPr.start, pPr.end, `<w:pPr><w:rPr>${markXml}</w:rPr></w:pPr>`);
  const next = pPr.children.find((child) => isWord(child, "sectPr") || isWord(child, "pPrChange"));
  const at = next ? next.start : pPr.end - `</${pPr.name}>`.length;
  return splice(at, at, `<w:rPr>${markXml}</w:rPr>`);
};

/**
 * A new paragraph holding `text`, for putting after (or before) `template`, whose paragraph
 * properties and first run's formatting it copies. A section break, a formatting revision
 * and the template's own paragraph-mark formatting are not copied. With a revision, the
 * text and the paragraph mark are tracked insertions. `\n` in the text is a line break.
 */
export const insertParagraphXml = (
  text: string,
  template: JxmlParagraph | undefined,
  revision: TrackedRevision | null
): string => {
  refusePlaceholder(text);
  const templateRoot = template?.xml
    ? parseXmlElements(template.xml, { w: WORD_NS })[0]
    : undefined;
  const templatePPr = templateRoot?.children.find((child) => isWord(child, "pPr"));
  const pPrInner =
    template?.xml && templatePPr && templatePPr.openEnd !== templatePPr.end
      ? templatePPr.children
          .filter((child) => !["rPr", "sectPr", "pPrChange"].some((local) => isWord(child, local)))
          .map((child) => template.xml.slice(child.start, child.end))
          .join("")
      : "";
  const markXml = revision ? `<w:ins ${revisionAttributes(revision)}/>` : "";
  const pPrXml =
    pPrInner || markXml
      ? `<w:pPr>${pPrInner}${markXml ? `<w:rPr>${markXml}</w:rPr>` : ""}</w:pPr>`
      : "";
  const rPrXml = withoutFormattingRevision(
    template?.runs.find((run) => run.type === "run" && run.rPrXml)?.rPrXml ?? ""
  );
  const runXml = text ? `<w:r>${rPrXml}${insertedContentXml(text)}</w:r>` : "";
  const content =
    runXml && revision ? `<w:ins ${revisionAttributes(revision)}>${runXml}</w:ins>` : runXml;
  const xml = `<w:p>${pPrXml}${content}</w:p>`;
  const reread = documentToJsonFXP(
    `<w:document xmlns:w="${WORD_NS}"><w:body>${xml}</w:body></w:document>`
  );
  if (reread.length !== 1 || reread[0].text !== text)
    throw new Error("The new paragraph does not read back as the expected text.");
  return xml;
};

/**
 * Delete a whole paragraph: with a revision, its text and its paragraph mark become tracked
 * deletions; without one, it is removed (an empty string). Refuses a paragraph holding an
 * image, equation or field, as `applyParagraphEdits` does. `keepMark` deletes only the text,
 * for a paragraph whose mark can't go (the last one in a table cell).
 */
export const deleteParagraphXml = (
  paragraph: JxmlParagraph,
  revision: TrackedRevision | null,
  { keepMark = false }: { keepMark?: boolean } = {}
): string => {
  if (keepMark) {
    if (!paragraph.text) return paragraph.xml;
    return applyParagraphEdits(
      paragraph,
      [{ start: 0, end: paragraph.text.length, insert: "" }],
      revision
    );
  }
  if (!revision) {
    if (paragraph.runs.some((run) => run.type === "field"))
      throw new Error("Deleting this paragraph would remove a field.");
    return "";
  }
  const xml = applyParagraphEdits(
    paragraph,
    [{ start: 0, end: paragraph.text.length, insert: "" }],
    revision
  );
  return markParagraph(xml, `<w:del ${revisionAttributes(revision)}/>`);
};

/* #endregion */

/* #region Splicing */

/**
 * Put edited paragraphs back into the XML part they were read from (`documentXml`, or the
 * comments part for comment bodies), by source position. Throws if a paragraph's XML is no
 * longer at its recorded position, which means the part changed after it was read.
 */
export const spliceParagraphs = (
  sourceXml: string,
  patches: { paragraph: JxmlParagraph; xml: string }[]
): string => {
  const sorted = [...patches].sort(
    (a, b) => (b.paragraph.source?.start ?? 0) - (a.paragraph.source?.start ?? 0)
  );
  let out = sourceXml;
  let limit = Number.POSITIVE_INFINITY;
  for (const { paragraph, xml } of sorted) {
    const { source } = paragraph;
    if (!source) throw new Error("Read paragraphs with includeRawXml to splice them back.");
    if (source.end > limit) throw new Error(`Paragraph ${paragraph.id} is patched twice.`);
    if (sourceXml.slice(source.start, source.end) !== paragraph.xml)
      throw new Error(`Paragraph ${paragraph.id} has changed since it was read; reparse.`);
    out = out.slice(0, source.start) + xml + out.slice(source.end);
    limit = source.start;
  }
  return out;
};

/* #endregion */

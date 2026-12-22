//* Reads Word's main document part into the internal representation (Jxml): paragraphs
// with runs, offsets and their source XML, numbering labels, tracked changes, tables and
// comment markers. Parsing uses fast-xml-parser with tuned options, not DOM APIs.
//
// Input is XML only: Word's Flat OPC package (body.getOoxml()) or the document, numbering
// and styles parts. This module does not open .docx files.

import { extractDocxComments } from "./docxComments";
import { attribute, PACKAGE_NS, parseXmlElements } from "./docxXml";
import type {
  JxmlRun,
  JxmlImage,
  JxmlParagraph,
  JxmlParagraphFormatting,
  JxmlTable,
  JxmlTableRow,
  JxmlTableCell,
  JxmlParagraphBlock,
  JxmlBlock,
  ParseOptions,
  ImageRelationshipData,
  RelationshipInfo,
  RunFormattingInfo,
  JxmlCommentMarker,
  JxmlDocument,
  DocxXmlParts,
} from "./docxTypes";
import { XMLParser } from "fast-xml-parser";

/* #region Public entrypoints */

export const parseDocumentXmlToDocument = (
  parts: DocxXmlParts,
  options: ParseOptions = {}
): JxmlDocument => {
  const blocks = documentToBlocksFXP(
    parts.documentXml,
    parts.numberingXml,
    parts.stylesXml,
    options
  );
  const paragraphs = blocks.flatMap((block) =>
    block.blockType === "paragraph"
      ? [block]
      : block.rows.flatMap((row) => row.cells.flatMap((cell) => cell.paragraphs))
  );
  const metadata = options.includeComments
    ? extractDocxComments(parts, paragraphs, (xml) =>
        documentToBlocksFXP(xml, parts.numberingXml, parts.stylesXml, {
          ...options,
          includeComments: false,
          assets: undefined,
        })
      )
    : { comments: [], warnings: [] };
  return { blocks, paragraphs, ...metadata };
};

export const parseFlatOpcToDocument = (
  flatOpc: string,
  options: ParseOptions = {}
): JxmlDocument => {
  const parts = parseFlatOpcParts(flatOpc, options);
  const images = options.includeImages
    ? collectImagesFromFlatOpc(parts.documentRelsXml, parts.mediaParts)
    : undefined;
  const optionsV2 = images
    ? {
        ...options,
        assets: {
          images: new Map([...(options.assets?.images ?? []), ...images.images]),
          relationships: new Map([
            ...(options.assets?.relationships ?? []),
            ...images.relationships,
          ]),
        },
      }
    : options;
  return parseDocumentXmlToDocument(parts, optionsV2);
};

/** The paragraphs of a document part, in order, table cells included. */
export const parseDocumentXmlToParagraphs = (
  documentXml: string,
  numberingXml?: string,
  stylesXml?: string,
  options: ParseOptions = {}
): JxmlParagraph[] => {
  return documentToJsonFXP(documentXml, numberingXml, stylesXml, options);
};

/* #endregion */

/* #region FXP Options */
const parser = new XMLParser({
  ignoreAttributes: false,
  // remove namespace prefixes so tags/attrs become 'p', 'r', 't', 'val', etc.
  removeNSPrefix: true,
  attributeNamePrefix: "@_",
  // Keep text as strings; FXP already gives string values for leaf nodes
  trimValues: false,
  // Keep orderless mode for speed
  //paragraphToJsonFXPpreserveOrder: false,
  parseTagValue: false, // keep <w:t> text as strings ("1." stays "1.")
  parseAttributeValue: false, // keep attrs as strings too
});

const parserOrdered = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  attributeNamePrefix: "@_",
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
  preserveOrder: true, // <-- ordered array form
});

/* #endregion */

/* #region Helpers */
const asArray = <T>(v: T | T[] | undefined): T[] => {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
};

const attr = (node: any, name: string): string | undefined => {
  if (!node) return undefined;
  return node[`@_${name}`] ?? node[`@_xml:${name}`] ?? node[`@_:${name}`];
};

/** Best-effort to find <w:body>... and each <w:p> region boundaries in the raw XML for per-paragraph xml capture. */
/**
 * Slice out every top-level <w:p> element.
 *
 * Uses the depth-aware extractor rather than a non-greedy regex: a paragraph
 * that contains a text box (w:pict / mc:AlternateContent → w:txbxContent → w:p)
 * has nested <w:p> elements, and a non-greedy `.*?</w:p>` truncates the outer
 * paragraph at the inner close tag, then re-scans the remainder as a phantom
 * paragraph. Nested paragraphs are absorbed into their parent's slice; their
 * runs are still walked (and their text emitted) by paragraphToJsonFXP.
 */
export const sliceParagraphXmls = (documentXml: string): string[] => {
  return sliceChildXmls(documentXml, "w:p");
};

type BlockSlice = { type: "paragraph" | "table"; xml: string };

const sliceBlockXmls = (documentXml: string): BlockSlice[] => {
  const blocks: BlockSlice[] = [];
  const bodyMatch = documentXml.match(/<w:body[\s\S]*<\/w:body>/);
  const scope = bodyMatch ? bodyMatch[0] : documentXml;
  const extractor = createElementExtractor(scope);
  let next: { tag: string; xml: string } | undefined;
  while ((next = extractor.take(["w:p", "w:tbl"]))) {
    blocks.push({
      type: next.tag === "w:tbl" ? "table" : "paragraph",
      xml: next.xml,
    });
  }
  return blocks;
};

const sliceChildXmls = (sourceXml: string, tagName: string): string[] => {
  const out: string[] = [];
  const extractor = createElementExtractor(sourceXml);
  let next: { tag: string; xml: string } | undefined;
  while ((next = extractor.take([tagName]))) {
    out.push(next.xml);
  }
  return out;
};

const normalizePartPath = (path: string | undefined): string | undefined => {
  if (!path) return undefined;
  const sanitized = path.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!sanitized) return undefined;
  const parts = sanitized.split("/").filter((part) => part.length > 0);
  const stack: string[] = [];
  for (const part of parts) {
    if (part === ".") continue;
    if (part === "..") {
      if (stack.length) stack.pop();
      continue;
    }
    stack.push(part);
  }
  return stack.join("/");
};

const resolveRelationshipTarget = (
  basePath: string,
  target: string | undefined
): string | undefined => {
  if (!target) return undefined;
  if (target.startsWith("/")) return normalizePartPath(target);
  if (/^[a-z]+:/i.test(target)) return target; // external target (http:, file:, etc.)
  const baseNormalized = normalizePartPath(basePath);
  const baseParts = baseNormalized ? baseNormalized.split("/") : [];
  if (baseParts.length) baseParts.pop(); // remove filename
  const targetParts = target.replace(/\\/g, "/").split("/");
  for (const part of targetParts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (baseParts.length) baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return baseParts.join("/");
};

const parseRelationshipNodes = (relsXml: string): any[] => {
  const root = parser.parse(relsXml);
  const relationships = root?.Relationships ?? root?.relationships ?? root;
  const relArray = relationships?.Relationship ?? relationships?.relationship;
  return asArray(relArray);
};

export type ElementExtractor = {
  take(tagNames: string[]): { tag: string; xml: string } | undefined;
  getCursor(): number;
};

/**
 * Regex cache for the element extractor. `take()` runs once per element for
 * every paragraph/run in the document, so compiling these on each call was a
 * measurable cost. Both patterns are stateful (`g` + `lastIndex`), so every
 * user must set `lastIndex` before calling `exec`.
 */
const openTagReCache = new Map<string, RegExp>();
const closeTagReCache = new Map<string, RegExp>();

const openTagRe = (tagName: string): RegExp => {
  let re = openTagReCache.get(tagName);
  if (!re) {
    re = new RegExp(`<${tagName}(?=[\\s/>])`, "g");
    openTagReCache.set(tagName, re);
  }
  return re;
};

const closeTagRe = (tagName: string): RegExp => {
  let re = closeTagReCache.get(tagName);
  if (!re) {
    re = new RegExp(`</${tagName}\\s*>`, "g");
    closeTagReCache.set(tagName, re);
  }
  return re;
};

/**
 * Sequential, depth-aware reader for verbatim element slices.
 *
 * `take()` returns the earliest of the requested tags at or after the cursor,
 * consuming its whole subtree, so listing every container tag in one call
 * yields direct-child semantics. The returned `xml` is a verbatim substring of
 * `source` — combined with `getCursor()` the caller can reconstruct the gaps
 * between elements byte-for-byte, which is what makes lossless rewriting of a
 * paragraph possible.
 */
export const createElementExtractor = (source: string): ElementExtractor => {
  let cursor = 0;

  /** Scan from `start` (index of `<tag`) to the matching close tag, honouring nesting. */
  const findFrom = (
    tagName: string,
    start: number
  ): { xml: string; endIndex: number } | undefined => {
    const startTagEnd = source.indexOf(">", start);
    if (startTagEnd === -1) return undefined;
    if (source[startTagEnd - 1] === "/") {
      // self-closing: <w:p/>
      return { xml: source.slice(start, startTagEnd + 1), endIndex: startTagEnd + 1 };
    }

    const openRe = openTagRe(tagName);
    const closeRe = closeTagRe(tagName);
    let depth = 1;
    let searchPos = startTagEnd + 1;

    while (searchPos < source.length) {
      openRe.lastIndex = searchPos;
      const openHit = openRe.exec(source);
      closeRe.lastIndex = searchPos;
      const closeHit = closeRe.exec(source);

      // Unbalanced document: no close tag left for an element we know is open.
      if (!closeHit) return undefined;

      if (openHit && openHit.index < closeHit.index) {
        const nestedTagEnd = source.indexOf(">", openHit.index);
        if (nestedTagEnd === -1) return undefined;
        // A self-closing nested tag opens and closes in one go — don't count it.
        if (source[nestedTagEnd - 1] !== "/") depth++;
        searchPos = nestedTagEnd + 1;
        continue;
      }

      depth--;
      const endIndex = closeHit.index + closeHit[0].length;
      if (depth === 0) return { xml: source.slice(start, endIndex), endIndex };
      searchPos = endIndex;
    }
    return undefined;
  };

  return {
    take(tagNames: string[]) {
      let best: { tag: string; start: number } | undefined;
      for (const tag of tagNames) {
        const re = openTagRe(tag);
        re.lastIndex = cursor;
        const match = re.exec(source);
        if (match && (!best || match.index < best.start)) best = { tag, start: match.index };
      }
      if (!best) return undefined;
      const result = findFrom(best.tag, best.start);
      if (!result) return undefined;
      cursor = result.endIndex;
      return { tag: best.tag, xml: result.xml };
    },
    getCursor() {
      return cursor;
    },
  };
};

export const collectImagesFromFlatOpc = (
  documentRelsXml?: string,
  mediaParts?: Map<string, { data: string; contentType?: string }>
): { images: Map<string, ImageRelationshipData>; relationships: Map<string, RelationshipInfo> } => {
  if (!documentRelsXml) {
    return {
      images: new Map<string, ImageRelationshipData>(),
      relationships: new Map<string, RelationshipInfo>(),
    };
  }

  const relNodes = parseRelationshipNodes(documentRelsXml);
  const images = new Map<string, ImageRelationshipData>();
  const relationships = new Map<string, RelationshipInfo>();

  for (const rel of relNodes) {
    const id = attr(rel, "Id");
    const type = attr(rel, "Type");
    const target = attr(rel, "Target");
    const targetMode = attr(rel, "TargetMode");
    if (!id) continue;

    relationships.set(id, { type, target, targetMode });

    if (!type?.includes("/image")) continue;

    const normalizedTarget = normalizePartPath(target ?? "");
    let key: string | undefined = normalizedTarget;
    if (mediaParts && normalizedTarget && !mediaParts.has(normalizedTarget)) {
      const alt = normalizedTarget.startsWith("word/")
        ? normalizedTarget
        : `word/${normalizedTarget.replace(/^\/+/, "")}`;
      if (mediaParts.has(alt)) key = alt;
    }

    const part = key && mediaParts ? mediaParts.get(key) : undefined;
    const info: ImageRelationshipData = {
      relationshipId: id,
      target: key ?? normalizedTarget ?? target,
      filename: key ? key.split("/").pop() : undefined,
      contentType: part?.contentType,
      data: part?.data,
      targetMode,
      isExternal: targetMode?.toLowerCase() === "external",
      linkTarget: targetMode?.toLowerCase() === "external" ? target : undefined,
    };

    images.set(id, info);
  }

  return { images, relationships };
};

/* #endregion */

/* #region Track-change & run text */
const leafText = (value: any): string => {
  if (value == null) return "";
  if (typeof value === "object") return String(value["#text"] ?? "");
  return String(value);
};

const textFromRunFXP = (r: any): string =>
  asArray(r.t).map(leafText).join("") +
  "\t".repeat(asArray(r.tab).length) +
  "\n".repeat(asArray(r.br).length + asArray(r.cr).length) +
  asArray(r.delText).map(leafText).join("");

// Grouped XML nodes cannot retain t/tab/br ordering; normal parsing uses this ordered view.
const textFromOrderedRun = (children: any[]): string =>
  children
    .map((child) => {
      if ("t" in child || "delText" in child) {
        const value = child.t ?? child.delText;
        return Array.isArray(value)
          ? value.map((node: any) => leafText(node)).join("")
          : leafText(value);
      }
      if ("tab" in child) return "\t";
      if ("br" in child || "cr" in child) return "\n";
      return "";
    })
    .join("");

const textFromInsertionFXP = (ins: any): string => {
  let out = "";
  // Gather all child runs under <ins>
  const runs = asArray(ins.r);
  for (const r of runs) out += textFromRunFXP(r);
  // some producers put nested <ins><ins>... handle generically
  const nested = asArray(ins.ins);
  for (const n of nested) out += textFromInsertionFXP(n);
  return out;
};

const textFromDeletionFXP = (del: any): string => {
  let out = "";
  const dels = asArray(del.delText);
  for (const d of dels) out += typeof d === "string" ? d : (d?.["#text"] ?? "");
  const runs = asArray(del.r);
  for (const r of runs) out += textFromRunFXP(r);
  const nested = asArray(del.del);
  for (const n of nested) out += textFromDeletionFXP(n);
  return out;
};

type ImageReference = {
  embedRelationshipId?: string;
  linkRelationshipId?: string;
  altText?: string;
  name?: string;
  title?: string;
  widthEmu?: number;
  heightEmu?: number;
  isInline?: boolean;
};

const parseExtent = (container: any): { widthEmu?: number; heightEmu?: number } => {
  const extent = container?.extent ?? container?.extentCxCy ?? container?.inline?.extent;
  if (!extent) return {};
  const width = Number(attr(extent, "cx"));
  const height = Number(attr(extent, "cy"));
  const result: { widthEmu?: number; heightEmu?: number } = {};
  if (Number.isFinite(width)) result.widthEmu = width;
  if (Number.isFinite(height)) result.heightEmu = height;
  return result;
};

const extractImageReferencesFromDrawing = (drawing: any): ImageReference[] => {
  const refs: ImageReference[] = [];
  if (!drawing) return refs;

  const containers: Array<{ node: any; inline: boolean }> = [
    ...asArray(drawing.inline).map((node) => ({ node, inline: true })),
    ...asArray(drawing.anchor).map((node) => ({ node, inline: false })),
  ];

  for (const { node: container, inline } of containers) {
    const docPr = container?.docPr;
    const base: ImageReference = {
      altText: attr(docPr, "descr") ?? attr(docPr, "title") ?? attr(docPr, "name"),
      title: attr(docPr, "title"),
      name: attr(docPr, "name"),
      widthEmu: undefined,
      heightEmu: undefined,
      isInline: inline,
    };
    const extent = parseExtent(container);
    if (extent.widthEmu != null) base.widthEmu = extent.widthEmu;
    if (extent.heightEmu != null) base.heightEmu = extent.heightEmu;

    const graphic = container?.graphic;
    const graphicDatas = asArray(graphic?.graphicData);
    for (const graphicData of graphicDatas) {
      const pics = asArray(graphicData?.pic);
      for (const pic of pics) {
        const blipFill = pic?.blipFill;
        const blip = blipFill?.blip;
        if (!blip) continue;
        const embed = attr(blip, "embed");
        const link = attr(blip, "link");
        if (!embed && !link) continue;
        refs.push({
          ...base,
          embedRelationshipId: embed ?? undefined,
          linkRelationshipId: link ?? undefined,
        });
      }
    }
  }
  return refs;
};

const extractImageReferencesFromPict = (pict: any): ImageReference[] => {
  const refs: ImageReference[] = [];
  if (!pict) return refs;
  for (const shape of asArray(pict.shape)) {
    const imagedata = shape?.imagedata;
    if (!imagedata) continue;
    const embed = attr(imagedata, "id") ?? attr(imagedata, "embed");
    const title = attr(imagedata, "title");
    if (!embed) continue;
    refs.push({
      embedRelationshipId: embed,
      altText: title,
      title,
      isInline: true,
    });
  }
  return refs;
};

const extractImageReferencesFromObject = (obj: any): ImageReference[] => {
  const refs: ImageReference[] = [];
  if (!obj) return refs;
  for (const shape of asArray(obj.shape)) {
    refs.push(...extractImageReferencesFromPict({ shape }));
  }
  return refs;
};

const extractImageReferencesFromRunNode = (r: any): ImageReference[] => {
  const refs: ImageReference[] = [];
  for (const drawing of asArray(r?.drawing)) {
    refs.push(...extractImageReferencesFromDrawing(drawing));
  }
  for (const pict of asArray(r?.pict)) {
    refs.push(...extractImageReferencesFromPict(pict));
  }
  for (const obj of asArray(r?.object)) {
    refs.push(...extractImageReferencesFromObject(obj));
  }
  return refs;
};

const buildImageRuns = (
  refs: ImageReference[],
  imageMap?: Map<string, ImageRelationshipData>,
  relationshipMap?: Map<string, RelationshipInfo>
): JxmlRun[] => {
  const runs: JxmlRun[] = [];
  for (const ref of refs) {
    const primaryId = ref.embedRelationshipId ?? ref.linkRelationshipId;
    if (!primaryId) continue;

    const embedInfo = ref.embedRelationshipId ? imageMap?.get(ref.embedRelationshipId) : undefined;
    const linkInfo = ref.linkRelationshipId
      ? relationshipMap?.get(ref.linkRelationshipId)
      : undefined;

    const image: JxmlImage = {
      relationshipId: primaryId,
      embedRelationshipId: ref.embedRelationshipId,
      linkRelationshipId: ref.linkRelationshipId,
      target: embedInfo?.target,
      filename: embedInfo?.filename,
      contentType: embedInfo?.contentType,
      data: embedInfo?.data,
      targetMode: embedInfo?.targetMode,
      altText: ref.altText ?? embedInfo?.linkTarget,
      title: ref.title,
      name: ref.name,
      widthEmu: ref.widthEmu,
      heightEmu: ref.heightEmu,
      isInline: ref.isInline,
      linkTarget: linkInfo?.target ?? embedInfo?.linkTarget,
    };

    if (embedInfo?.isExternal) {
      image.targetMode = embedInfo.targetMode ?? "External";
    }

    runs.push({ text: "<jxon:image>", type: "image", formatting: {}, image });
  }
  return runs;
};

const isUnderlineEnabled = (uNode: any): boolean => {
  if (uNode == null) return false;
  const val = typeof uNode === "object" ? attr(uNode, "val") : undefined;
  if (val == null) return true;
  const normalized = String(val).toLowerCase();
  return normalized !== "none" && normalized !== "false" && normalized !== "0";
};

const extractRunFormattingFromRPr = (rPr: any): RunFormattingInfo | undefined => {
  if (!rPr) return;
  const fmt: RunFormattingInfo = {};
  let hasValue = false;
  if (isUnderlineEnabled(rPr.u)) {
    fmt.underlined = true;
    hasValue = true;
  }
  if (rPr.strike != null || rPr.dstrike != null) {
    fmt.strikethrough = true;
    hasValue = true;
  }
  const va = attr(rPr?.vertAlign, "val")?.toLowerCase();
  if (va === "subscript") {
    fmt.subscript = true;
    hasValue = true;
  } else if (va === "superscript") {
    fmt.superscript = true;
    hasValue = true;
  }
  return hasValue ? fmt : undefined;
};

const applyRunFormattingDefaults = (target: JxmlRun["formatting"], source?: RunFormattingInfo) => {
  if (!source) return;
  if (source.underlined && target.underlined == null) target.underlined = true;
  if (source.strikethrough && target.strikethrough == null) target.strikethrough = true;
  if (source.subscript && target.subscript == null) target.subscript = true;
  if (source.superscript && target.superscript == null) target.superscript = true;
};

const formattingFromRunFXP = (
  r: any,
  stylesResolver?: StylesResolverFXP,
  _num?: number
): JxmlRun["formatting"] => {
  const fmt: JxmlRun["formatting"] = {};
  const rPr = r?.rPr;
  if (rPr) {
    const direct = extractRunFormattingFromRPr(rPr);

    if (direct) Object.assign(fmt, direct);
    if (stylesResolver) {
      const styleId = attr(rPr?.rStyle, "val");
      if (styleId) {
        const styleFmt = stylesResolver.resolveRunFormatting(styleId);
        applyRunFormattingDefaults(fmt, styleFmt);
      }
    }
  }
  return fmt;
};

const sameFormatting = (a: JxmlRun["formatting"], b: JxmlRun["formatting"]): boolean => {
  return (
    !!a.underlined === !!b.underlined &&
    !!a.strikethrough === !!b.strikethrough &&
    !!a.subscript === !!b.subscript &&
    !!a.superscript === !!b.superscript
  );
};

const mergeAdjacentRunsFXP = (runs: JxmlRun[]): JxmlRun[] => {
  if (runs.length <= 1) return runs;
  const out: JxmlRun[] = [];
  let acc = runs[0];
  for (let i = 1; i < runs.length; i++) {
    const cur = runs[i];
    const mergeable =
      cur.type === acc.type &&
      (cur.type === "run" || cur.type === "insertion" || cur.type === "deletion") &&
      sameFormatting(cur.formatting, acc.formatting);
    if (mergeable) {
      acc = { ...acc, text: acc.text + cur.text };
    } else {
      out.push(acc);
      acc = cur;
    }
  }
  out.push(acc);
  return out;
};
/* #endregion */

type ParagraphParseContext = {
  numberingResolver?: NumberingResolverFXP;
  listCounter?: ListCounterFXP;
  stylesResolver?: StylesResolverFXP;
  includeFormatting: boolean;
  includeRunFormatting: boolean;
  includeImages: boolean;
  includeMathML: boolean;
  includeParagraphXml: boolean;
  includeRawXml: boolean;
  includeComments: boolean;
  sourceXml?: string;
  sourceCursor: number;
  imageMap?: Map<string, ImageRelationshipData>;
  relationshipMap?: Map<string, RelationshipInfo>;
};

type ParagraphIndexRef = { value: number };

/* #region Numbering (FXP) */

type LvlDef = { ilvl: number; numFmt: string; lvlText: string; start: number };
type NumDef = {
  numId: number;
  abstractNumId: number;
  overrides: Map<number, Partial<LvlDef> & { startOverride?: number }>;
};

class NumberingResolverFXP {
  private nums = new Map<number, NumDef>();
  private abstracts = new Map<number, Map<number, LvlDef>>();
  constructor(numberingXmlStr?: string) {
    if (numberingXmlStr) this.parse(parser.parse(numberingXmlStr));
  }
  private parse(nroot: any) {
    const numbering = nroot?.numbering;
    if (!numbering) return;

    // abstractNum[]
    for (const abs of asArray(numbering.abstractNum)) {
      const abstractNumId = Number(attr(abs, "abstractNumId"));
      if (!Number.isFinite(abstractNumId)) continue;
      const levels = new Map<number, LvlDef>();
      for (const lvl of asArray(abs.lvl)) {
        const ilvl = Number(attr(lvl, "ilvl") ?? 0);
        const numFmt = String(attr(lvl?.numFmt, "val") ?? "decimal");
        const lvlText = String(attr(lvl?.lvlText, "val") ?? "%1.");
        const start = Number(attr(lvl?.start, "val") ?? 1);
        levels.set(ilvl, { ilvl, numFmt, lvlText, start: Number.isFinite(start) ? start : 1 });
      }
      this.abstracts.set(abstractNumId, levels);
    }

    // num[]
    for (const num of asArray(numbering.num)) {
      const numId = Number(attr(num, "numId"));
      if (!Number.isFinite(numId)) continue;
      const abstractNumId = Number(attr(num?.abstractNumId, "val"));
      if (!Number.isFinite(abstractNumId)) continue;

      const overrides = new Map<number, Partial<LvlDef> & { startOverride?: number }>();
      for (const o of asArray(num.lvlOverride)) {
        const ilvl = Number(attr(o, "ilvl"));
        if (!Number.isFinite(ilvl)) continue;
        const startOverride = o.startOverride ? Number(attr(o.startOverride, "val")) : undefined;
        const lvl = o.lvl;
        const partial: Partial<LvlDef> & { startOverride?: number } = {};
        if (lvl) {
          const numFmt = attr(lvl?.numFmt, "val");
          const lvlText = attr(lvl?.lvlText, "val");
          const start = attr(lvl?.start, "val");
          if (numFmt) partial.numFmt = numFmt;
          if (lvlText) partial.lvlText = lvlText;
          if (start != null) partial.start = Number(start);
        }
        if (startOverride != null && Number.isFinite(startOverride))
          partial.startOverride = startOverride;
        overrides.set(ilvl, partial);
      }
      this.nums.set(numId, { numId, abstractNumId, overrides });
    }
  }
  resolveLevel(numId: number, ilvl: number): LvlDef | undefined {
    const num = this.nums.get(numId);
    if (!num) return;
    const base = this.abstracts.get(num.abstractNumId)?.get(ilvl);
    if (!base) return;
    const ov = num.overrides.get(ilvl);
    if (!ov) return { ...base };
    return {
      ilvl,
      numFmt: (ov.numFmt as string) ?? base.numFmt,
      lvlText: (ov.lvlText as string) ?? base.lvlText,
      start: ov.start ?? base.start,
    };
  }
  startOverride(numId: number, ilvl: number): number | undefined {
    const num = this.nums.get(numId);
    return num?.overrides.get(ilvl)?.startOverride;
  }
}

class ListCounterFXP {
  private counters = new Map<number, Map<number, number>>();
  currentLabel(resolver: NumberingResolverFXP, numId: number, ilvl: number): string | undefined {
    const lvl = resolver.resolveLevel(numId, ilvl);
    if (!lvl) return;
    const levels = this.counters.get(numId) ?? new Map<number, number>();
    this.counters.set(numId, levels);

    const cur = levels.get(ilvl);
    let value: number;
    if (cur == null) {
      // First item at this level (or the first since a shallower level reset it).
      // w:startOverride only applies to that first item — applying it on every
      // item would pin the whole list to the same number.
      const ovr = resolver.startOverride(numId, ilvl);
      value = ovr != null && Number.isFinite(ovr) ? ovr : Math.max(1, lvl.start || 1);
    } else {
      value = cur + 1;
    }
    levels.set(ilvl, value);
    // Moving to a shallower level restarts every deeper level.
    for (const k of Array.from(levels.keys())) if (k > ilvl) levels.delete(k);

    // %1..%N in lvlText refer to levels 0..N-1, so a multi-level label such as
    // "%1.%2." needs the whole counter stack, not just the current level.
    const values: number[] = [];
    const numFmts: string[] = [];
    for (let i = 0; i <= ilvl; i++) {
      const levelDef = i === ilvl ? lvl : resolver.resolveLevel(numId, i);
      const seen = levels.get(i);
      values.push(seen ?? Math.max(1, levelDef?.start || 1));
      numFmts.push(levelDef?.numFmt ?? "decimal");
    }
    return renderLevelText(lvl.lvlText, numFmts, values);
  }
}

const toRoman = (n: number): string => {
  if (n <= 0) return `${n}`;
  const vals = [1000, 900, 500, 400, 100, 90, 50, 40, 10, 9, 5, 4, 1];
  const syms = ["M", "CM", "D", "CD", "C", "XC", "L", "XL", "X", "IX", "V", "IV", "I"];
  let res = "",
    i = 0;
  let remaining = n;
  while (remaining > 0) {
    while (remaining >= vals[i]) {
      res += syms[i];
      remaining -= vals[i];
    }
    i++;
  }
  return res;
};
const toAlpha = (n: number, upper: boolean): string => {
  let s = "";
  let remaining = n;
  while (remaining > 0) {
    remaining--;
    s = String.fromCharCode(97 + (remaining % 26)) + s;
    remaining = Math.floor(remaining / 26);
  }
  return upper ? s.toUpperCase() : s;
};
const formatNumber = (n: number, numFmt: string): string => {
  switch (numFmt) {
    case "decimal":
      return String(n);
    case "lowerLetter":
      return toAlpha(n, false);
    case "upperLetter":
      return toAlpha(n, true);
    case "lowerRoman":
      return toRoman(n).toLowerCase();
    case "upperRoman":
      return toRoman(n);
    case "bullet":
      return "";
    default:
      return String(n);
  }
};
/**
 * Expand a lvlText template ("%1.", "%1.%2.", "Claim %1:") against the counter
 * stack. `values[i]` / `numFmts[i]` describe level i, which `%{i+1}` refers to.
 * Bullet levels carry a literal glyph with no placeholder and pass through.
 */
const renderLevelText = (lvlText: string, numFmts: string[], values: number[]): string => {
  if (!lvlText.includes("%")) return lvlText;
  return lvlText.replace(/%([1-9])/g, (_match, digit: string) => {
    const i = Number(digit) - 1;
    const value = values[i];
    if (value == null) return "";
    return formatNumber(value, numFmts[i] ?? "decimal");
  });
};

/* #endregion */

/* #region Styles resolver (FXP) */

type StyleNumPrPartial = { numId?: number; ilvl?: number };

class StylesResolverFXP {
  private paraStyleNumPr = new Map<string, StyleNumPrPartial>();
  private paraBasedOn = new Map<string, string>();
  private numStyleLinkByPara = new Map<string, string>();
  private numberingStyleNumPr = new Map<string, StyleNumPrPartial>();
  private numberingBasedOn = new Map<string, string>();
  private defaultNumPr?: StyleNumPrPartial;
  private styleNameById = new Map<string, string>();
  private runStyleFormatting = new Map<string, RunFormattingInfo>();
  private runBasedOn = new Map<string, string>();
  private defaultRunFormatting?: RunFormattingInfo;

  constructor(stylesXmlStr?: string) {
    if (stylesXmlStr) this.parse(parser.parse(stylesXmlStr));
  }

  private parse(sroot: any) {
    const styles = sroot?.styles;
    if (!styles) return;

    // docDefaults
    const defNumId = Number(attr(styles?.docDefaults?.pPrDefault?.pPr?.numPr?.numId, "val"));
    const defIlvl = Number(attr(styles?.docDefaults?.pPrDefault?.pPr?.numPr?.ilvl, "val"));
    if (Number.isFinite(defNumId) || Number.isFinite(defIlvl)) {
      this.defaultNumPr = {};
      if (Number.isFinite(defNumId)) this.defaultNumPr.numId = defNumId;
      if (Number.isFinite(defIlvl)) this.defaultNumPr.ilvl = defIlvl;
    }
    const defaultRunFmt = extractRunFormattingFromRPr(styles?.docDefaults?.rPrDefault?.rPr);
    if (defaultRunFmt) this.defaultRunFormatting = defaultRunFmt;

    for (const s of asArray(styles.style)) {
      const type = attr(s, "type");
      const styleId = attr(s, "styleId");
      if (!type || !styleId) continue;
      const basedOnId = attr(s?.basedOn, "val");
      const pPr = s?.pPr;
      const numPr = pPr?.numPr;
      const numId = Number(attr(numPr?.numId, "val"));
      const ilvl = Number(attr(numPr?.ilvl, "val"));
      const numStyleLink = attr(numPr?.numStyleLink, "val");
      const partial: StyleNumPrPartial = {};
      if (Number.isFinite(numId)) partial.numId = numId;
      if (Number.isFinite(ilvl)) partial.ilvl = ilvl;
      const styleName = attr(s?.name, "val");
      if (styleName) this.styleNameById.set(styleId, styleName);
      const runFmt = extractRunFormattingFromRPr(s?.rPr);

      if (type === "paragraph") {
        if (basedOnId) this.paraBasedOn.set(styleId, basedOnId);
        if (numStyleLink) this.numStyleLinkByPara.set(styleId, numStyleLink);
        if (partial.numId != null || partial.ilvl != null)
          this.paraStyleNumPr.set(styleId, partial);
      } else if (type === "numbering") {
        if (basedOnId) this.numberingBasedOn.set(styleId, basedOnId);
        if (partial.numId != null || partial.ilvl != null)
          this.numberingStyleNumPr.set(styleId, partial);
      } else if (type === "character") {
        if (basedOnId) this.runBasedOn.set(styleId, basedOnId);
        if (runFmt) this.runStyleFormatting.set(styleId, runFmt);
      }
    }
  }

  private climb(
    startId: string | undefined,
    basedOn: Map<string, string>,
    values: Map<string, any>
  ): any {
    if (!startId) return;
    const seen = new Set<string>();
    let cur = startId;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const v = values.get(cur);
      if (v) return v;
      cur = basedOn.get(cur) ?? "";
    }
    return;
  }

  resolveNumPrByParagraphStyle(styleId?: string): StyleNumPrPartial | undefined {
    if (!styleId) return;
    const direct = this.climb(styleId, this.paraBasedOn, this.paraStyleNumPr);
    const linkStart =
      this.numStyleLinkByPara.get(styleId) ??
      this.climb(styleId, this.paraBasedOn, this.numStyleLinkByPara as any);
    let fromLink: StyleNumPrPartial | undefined;
    if (linkStart)
      fromLink =
        this.climb(linkStart, this.numberingBasedOn, this.numberingStyleNumPr) ??
        this.numberingStyleNumPr.get(linkStart);
    return mergeNumPrFXP(direct, fromLink);
  }

  resolveDefaultNumPr(): StyleNumPrPartial | undefined {
    return this.defaultNumPr;
  }

  getStyleName(styleId?: string): string | undefined {
    if (!styleId) return undefined;
    return this.styleNameById.get(styleId);
  }

  resolveRunFormatting(styleId?: string): RunFormattingInfo | undefined {
    if (!styleId) return this.defaultRunFormatting;
    return (
      this.climb(styleId, this.runBasedOn, this.runStyleFormatting) ?? this.defaultRunFormatting
    );
  }
}

const mergeNumPrFXP = (
  a?: StyleNumPrPartial,
  b?: StyleNumPrPartial
): StyleNumPrPartial | undefined => {
  if (!a && !b) return;
  return { numId: a?.numId ?? b?.numId, ilvl: a?.ilvl ?? b?.ilvl };
};
/* #endregion */

/* #region Paragraph formatting (FXP) */
const numberingOf = (label: string, numberingId: number, numberingLevel: number) => ({
  numbering: label,
  numberingId,
  numberingLevel,
});

const paragraphFormattingFromPPrFXP = (
  p: any,
  numberingResolver?: NumberingResolverFXP,
  listCounter?: ListCounterFXP,
  stylesResolver?: StylesResolverFXP,
  includeFormatting: boolean = false
): JxmlParagraphFormatting => {
  const fmt: JxmlParagraphFormatting = {};
  const pPr = p?.pPr;
  if (!pPr) {
    // Still resolve numbering via defaults/styles if available
    const merged = mergeNumPrFXP(
      stylesResolver?.resolveNumPrByParagraphStyle(undefined),
      stylesResolver?.resolveDefaultNumPr()
    );
    if (numberingResolver && listCounter && merged?.numId != null) {
      const ilvl = merged.ilvl ?? 0;
      const label = listCounter.currentLabel(numberingResolver, merged.numId, ilvl);
      if (label) Object.assign(fmt, numberingOf(label, merged.numId, ilvl));
    }
    return fmt;
  }

  // --------- partial numPr from paragraph, style, default ---------
  const fromPara: StyleNumPrPartial | undefined = (() => {
    const numPr = pPr?.numPr;
    if (!numPr) return;
    const numId = Number(attr(numPr?.numId, "val"));
    const ilvl = Number(attr(numPr?.ilvl, "val"));
    const out: StyleNumPrPartial = {};
    if (Number.isFinite(numId)) out.numId = numId;
    if (Number.isFinite(ilvl)) out.ilvl = ilvl;
    return out.numId != null || out.ilvl != null ? out : undefined;
  })();

  const styleId = attr(pPr?.pStyle, "val");
  if (styleId) {
    fmt.styleId = styleId;
    const styleName = stylesResolver?.getStyleName(styleId);
    fmt.styleName = styleName ?? styleId;
  }

  const fromStyle: StyleNumPrPartial | undefined = styleId
    ? stylesResolver?.resolveNumPrByParagraphStyle(styleId)
    : undefined;

  const fromDefault = stylesResolver?.resolveDefaultNumPr();
  const merged = mergeNumPrFXP(fromPara, mergeNumPrFXP(fromStyle, fromDefault));

  if (numberingResolver && listCounter && merged?.numId != null) {
    const ilvl = merged.ilvl ?? 0;
    const label = listCounter.currentLabel(numberingResolver, merged.numId, ilvl);
    if (label) Object.assign(fmt, numberingOf(label, merged.numId, ilvl));
  }

  if (!includeFormatting) return fmt;

  // spacing
  const spacing = pPr?.spacing;
  if (spacing) {
    const before = attr(spacing, "before");
    const after = attr(spacing, "after");
    const line = attr(spacing, "line");
    const rule = attr(spacing, "lineRule") as JxmlParagraphFormatting["lineRule"] | undefined;
    if (before != null) fmt.spacingBefore = Number(before);
    if (after != null) fmt.spacingAfter = Number(after);
    if (line != null) fmt.lineSpacing = Number(line);
    if (rule && (rule === "auto" || rule === "exact" || rule === "atLeast")) fmt.lineRule = rule;
    if (fmt.spacingBefore != null) fmt.marginTop = fmt.spacingBefore;
    if (fmt.spacingAfter != null) fmt.marginBottom = fmt.spacingAfter;
  }

  // indents
  const ind = pPr?.ind;
  if (ind) {
    const left = attr(ind, "left");
    const right = attr(ind, "right");
    const first = attr(ind, "firstLine");
    const hang = attr(ind, "hanging");
    if (left != null) fmt.indentLeft = Number(left);
    if (right != null) fmt.indentRight = Number(right);
    if (first != null) fmt.firstLineIndent = Number(first);
    if (hang != null) fmt.hangingIndent = Number(hang);
  }

  // alignment
  const jc = pPr?.jc;
  const val = attr(jc, "val") as JxmlParagraphFormatting["alignment"] | undefined;
  if (val) fmt.alignment = val;

  return fmt;
};
/* #endregion */

const normalizeRunNodesFromOrderedChild = (node: any): any[] => {
  const raw = node?.r;
  if (!Array.isArray(raw)) return asArray(raw);
  if (!raw.length) return [];
  const converted = preserveOrderChildrenToNode(raw);
  if (!converted) return [];
  const attrs = node?.[":@"];
  if (attrs && typeof converted === "object" && !Array.isArray(converted)) {
    Object.assign(converted, attrs);
  }
  return [converted];
};

const preserveOrderChildrenToNode = (children: any[]): any => {
  const result: Record<string, any> = {};
  for (const child of children) {
    if (!child || typeof child !== "object") continue;
    const attr = child[":@"];
    const keys = Object.keys(child).filter((k) => k !== ":@");
    if (!keys.length) {
      if (attr) Object.assign(result, attr);
      continue;
    }
    for (const key of keys) {
      if (key === "#text") {
        const val = child[key];
        if (typeof val === "string") {
          result["#text"] = (result["#text"] ?? "") + val;
        } else if (val != null) {
          result["#text"] = val;
        }
        continue;
      }
      const rawValue = child[key];
      let normalized: any;
      if (Array.isArray(rawValue)) {
        normalized = preserveOrderChildrenToNode(rawValue);
        if (normalized && typeof normalized === "object" && !Array.isArray(normalized)) {
          if (!Object.keys(normalized).length) normalized = "";
        } else if (normalized == null) {
          normalized = "";
        }
      } else {
        normalized = rawValue;
      }

      if (attr) {
        if (normalized && typeof normalized === "object" && !Array.isArray(normalized)) {
          Object.assign(normalized, attr);
        } else {
          const attrHolder: Record<string, any> = {};
          Object.assign(attrHolder, attr);
          if (normalized !== "" && normalized != null) attrHolder["#text"] = normalized;
          normalized = attrHolder;
        }
      }

      const existing = result[key];
      if (existing === undefined) {
        result[key] = normalized;
      } else if (Array.isArray(existing)) {
        existing.push(normalized);
      } else {
        result[key] = [existing, normalized];
      }
    }
  }
  return result;
};

/* #region Paragraph conversion (FXP) */

export const paragraphToJsonFXP = (
  p: any,
  index: number,
  paragraphXml?: string,
  opts?: {
    numberingResolver?: NumberingResolverFXP;
    listCounter?: ListCounterFXP;
    stylesResolver?: StylesResolverFXP;
    includeFormatting?: boolean;
    includeRunFormatting?: boolean;
    includeImages?: boolean;
    includeMathML?: boolean;
    includeParagraphXml?: boolean;
    includeRawXml?: boolean;
    includeComments?: boolean;
    orderedChildren?: any[];
    imageMap?: Map<string, ImageRelationshipData>;
    relationshipMap?: Map<string, RelationshipInfo>;
  }
): JxmlParagraph => {
  const runs: JxmlRun[] = [];
  const commentMarkers: JxmlCommentMarker[] = [];
  const recordComment = (key: string, attrs: any) => {
    if (!opts?.includeComments) return;
    const id = attr(attrs, "id");
    if (id !== undefined)
      commentMarkers.push({
        id,
        kind:
          key === "commentRangeStart" ? "start" : key === "commentRangeEnd" ? "end" : "reference",
        offset: paragraphTextV2(runs).length,
      });
  };
  // ----- Try to obtain ordered children -----
  let orderedChildren: any[] | undefined = opts?.orderedChildren;

  // Case A: caller passed the ordered node list directly
  if (Array.isArray(p)) {
    orderedChildren = p;
  }
  // Case B: ordered children are under p.p (common preserveOrder shape)
  else if (Array.isArray(p?.p)) {
    orderedChildren = p.p;
  }
  // Case C: derive from the raw <w:p> slice if available
  else if (paragraphXml) {
    const arr = parserOrdered.parse(paragraphXml); // array in source order
    // find first { p: [...] } entry
    if (Array.isArray(arr)) {
      const holder = arr.find((n: any) => n && typeof n === "object" && "p" in n);
      const kids = holder?.p;
      if (Array.isArray(kids)) orderedChildren = kids;
    }
  }

  const rawXmlMode = opts?.includeRawXml === true && !!paragraphXml;
  const pPrXml =
    rawXmlMode && paragraphXml
      ? createElementExtractor(paragraphXml).take(["w:pPr"])?.xml
      : undefined;

  if (orderedChildren) {
    // Walk in exact source order
    const mathExtractor =
      opts?.includeMathML && paragraphXml ? createElementExtractor(paragraphXml) : undefined;
    const runExtractor =
      rawXmlMode && paragraphXml ? createElementExtractor(paragraphXml) : undefined;
    const paraExtractor =
      rawXmlMode && paragraphXml ? createElementExtractor(paragraphXml) : undefined;

    let fieldState: "none" | "in-field" = "none";
    let fieldStartCursor = 0;
    let currentHyperlinkRelId: string | undefined;
    let currentHyperlinkAnchor: string | undefined;

    const walkOrdered = (nodes: any[], revisionType: "run" | "insertion" | "deletion" = "run") => {
      for (const node of nodes) {
        if (!node || typeof node !== "object") continue;
        const attrs = node[":@"];
        const keys = Object.keys(node).filter((k) => k !== ":@" && k !== "#text");
        for (const key of keys) {
          if (key === "fldSimple") {
            // Consume the whole field, including all cached result runs. Otherwise the
            // next editable run could point at XML inside the field.
            const raw = runExtractor?.take(["w:fldSimple"]);
            mathExtractor?.take(["w:fldSimple"]);
            paraExtractor?.take(["w:fldSimple"]);
            if (runExtractor && !raw) throw new Error("Cannot locate simple field in XML.");
            if (fieldState === "in-field") continue;
            const field: JxmlRun = {
              type: "field",
              text: "<jxon:field>",
              formatting: {},
              ...(revisionType === "run" ? {} : { revision: revisionType }),
            };
            if (runExtractor && raw) {
              const end = runExtractor.getCursor();
              field.rawXml = raw.xml;
              field.source = { start: end - raw.xml.length, end };
            }
            runs.push(field);
            continue;
          }

          if (key === "r") {
            const runNodes = normalizeRunNodesFromOrderedChild({ r: node[key], ":@": attrs });
            for (const r of runNodes) {
              const rawRunResult = runExtractor?.take(["w:r"]);

              // Field state machine: check for fldChar in this run
              const fldChar = r.fldChar;
              if (fldChar) {
                const fldType = attr(fldChar, "fldCharType") ?? attr(fldChar, "type");
                if (fldType === "begin") {
                  fieldState = "in-field";
                  // The field starts at its begin run, not at the end of the previous run:
                  // bookmarks or a revision's opening tag can sit between the two.
                  if (rawXmlMode && rawRunResult && runExtractor)
                    fieldStartCursor = runExtractor.getCursor() - rawRunResult.xml.length;
                } else if (fldType === "end") {
                  const fieldRun: JxmlRun = {
                    text: "<jxon:field>",
                    type: "field",
                    formatting: {},
                    ...(revisionType === "run" ? {} : { revision: revisionType }),
                  };
                  if (rawXmlMode && paragraphXml && runExtractor) {
                    fieldRun.rawXml = paragraphXml.slice(
                      fieldStartCursor,
                      runExtractor.getCursor()
                    );
                    fieldRun.source = { start: fieldStartCursor, end: runExtractor.getCursor() };
                  }
                  runs.push(fieldRun);
                  fieldState = "none";
                }
                continue; // never emit fldChar runs as text
              }

              if (fieldState === "in-field") continue;

              const text = textFromOrderedRun(node[key]);
              if (text.length) {
                const r2: JxmlRun = {
                  text,
                  type: revisionType,
                  formatting:
                    opts?.includeRunFormatting === false
                      ? {}
                      : formattingFromRunFXP(r, opts?.stylesResolver, index),
                  hyperlinkRelId: currentHyperlinkRelId,
                  hyperlinkAnchor: currentHyperlinkAnchor,
                };
                if (rawRunResult) {
                  r2.source = {
                    start: (runExtractor?.getCursor() ?? 0) - rawRunResult.xml.length,
                    end: runExtractor?.getCursor() ?? 0,
                  };
                  r2.rawXml = rawRunResult.xml; // full <w:r>...</w:r> for lossless round-trip
                  r2.rPrXml = createElementExtractor(rawRunResult.xml).take(["w:rPr"])?.xml;
                }
                runs.push(r2);
              }

              if (opts?.includeImages) {
                const refs = extractImageReferencesFromRunNode(r);
                if (refs.length) {
                  const imageRuns = buildImageRuns(refs, opts?.imageMap, opts?.relationshipMap);
                  if (revisionType !== "run")
                    for (const image of imageRuns) image.revision = revisionType;
                  if (rawRunResult && imageRuns.length > 0) {
                    const imgXml = createElementExtractor(rawRunResult.xml).take([
                      "w:drawing",
                      "w:pict",
                      "w:object",
                    ]);
                    if (imgXml) {
                      for (const ir of imageRuns) {
                        ir.rawXml = imgXml.xml;
                        const start =
                          (runExtractor?.getCursor() ?? 0) -
                          rawRunResult.xml.length +
                          rawRunResult.xml.indexOf(imgXml.xml);
                        ir.source = { start, end: start + imgXml.xml.length };
                      }
                    }
                  }
                  runs.push(...imageRuns);
                }
              }

              if (revisionType !== "deletion") {
                for (const child of node[key]) {
                  if ("commentReference" in child) recordComment("commentReference", child[":@"]);
                }
              }

              if (opts?.includeMathML && mathExtractor) {
                for (let count = asArray(r.oMath).length; count > 0; count--) {
                  const extracted = mathExtractor.take(["m:oMath"]);
                  if (extracted) {
                    runs.push({
                      text: "<jxon:equation>",
                      type: "math",
                      formatting: {},
                      math: { omml: extracted.xml, display: false },
                      ...(revisionType === "run" ? {} : { revision: revisionType }),
                      ...(rawXmlMode
                        ? {
                            source: {
                              start: mathExtractor.getCursor() - extracted.xml.length,
                              end: mathExtractor.getCursor(),
                            },
                          }
                        : {}),
                      rawXml: extracted.xml,
                    });
                  }
                }
              }
            }
          } else if (key === "hyperlink") {
            const hlAttrs = node[":@"] ?? {};
            currentHyperlinkRelId = attr(hlAttrs, "id");
            currentHyperlinkAnchor = attr(hlAttrs, "anchor");
            const hlChildren = node[key];
            if (Array.isArray(hlChildren)) walkOrdered(hlChildren, revisionType);
            else if (hlChildren && typeof hlChildren === "object")
              walkOrdered([hlChildren], revisionType);
            currentHyperlinkRelId = undefined;
            currentHyperlinkAnchor = undefined;
          } else if (["ins", "del", "moveFrom", "moveTo"].includes(key)) {
            const nestedType =
              revisionType === "deletion" || key === "del" || key === "moveFrom"
                ? "deletion"
                : "insertion";
            const children = node[key];
            if (Array.isArray(children)) walkOrdered(children, nestedType);
          } else if (["commentRangeStart", "commentRangeEnd", "commentReference"].includes(key)) {
            if (revisionType !== "deletion") recordComment(key, attrs);
          } else if (key === "bookmarkStart" || key === "bookmarkEnd") {
            // Bookmarks are structural markers with no text content.
            // They remain verbatim in paragraph.xml; advance the extractor cursor
            // to stay in sync but do NOT emit a run.
            if (rawXmlMode && paraExtractor) {
              const tagName = key === "bookmarkStart" ? "w:bookmarkStart" : "w:bookmarkEnd";
              paraExtractor.take([tagName]);
            }
          } else if (key === "AlternateContent") {
            if (rawXmlMode && paraExtractor) {
              const acResult = paraExtractor.take(["mc:AlternateContent"]);
              runs.push({
                text: "<jxon:object>",
                type: "altContent",
                formatting: {},
                rawXml: acResult?.xml,
                ...(revisionType === "run" ? {} : { revision: revisionType }),
                ...(acResult
                  ? {
                      source: {
                        start: paraExtractor.getCursor() - acResult.xml.length,
                        end: paraExtractor.getCursor(),
                      },
                    }
                  : {}),
              });
            }
          } else if (key === "oMathPara") {
            if (opts?.includeMathML && mathExtractor) {
              for (let count = asArray(node.oMathPara).length; count > 0; count--) {
                const extracted = mathExtractor.take(["m:oMathPara"]);
                if (extracted) {
                  runs.push({
                    text: "<jxon:equation>",
                    type: "math",
                    formatting: {},
                    math: { omml: extracted.xml, display: true },
                    ...(revisionType === "run" ? {} : { revision: revisionType }),
                    ...(rawXmlMode
                      ? {
                          source: {
                            start: mathExtractor.getCursor() - extracted.xml.length,
                            end: mathExtractor.getCursor(),
                          },
                        }
                      : {}),
                    rawXml: extracted.xml,
                  });
                }
              }
            }
          } else if (key === "oMath") {
            if (opts?.includeMathML && mathExtractor) {
              for (let count = asArray(node.oMath).length; count > 0; count--) {
                const extracted = mathExtractor.take(["m:oMath"]);
                if (extracted) {
                  runs.push({
                    text: "<jxon:equation>",
                    type: "math",
                    formatting: {},
                    math: { omml: extracted.xml, display: !!node.oMathPara },
                    ...(revisionType === "run" ? {} : { revision: revisionType }),
                    ...(rawXmlMode
                      ? {
                          source: {
                            start: mathExtractor.getCursor() - extracted.xml.length,
                            end: mathExtractor.getCursor(),
                          },
                        }
                      : {}),
                    rawXml: extracted.xml,
                  });
                }
              }
            }
          } else {
            const child = node[key];
            if (Array.isArray(child)) walkOrdered(child, revisionType);
            else if (child && typeof child === "object") walkOrdered([child], revisionType);
          }
        }
      }
    };
    walkOrdered(orderedChildren);
  } else {
    // Fallback: grouped pass (not ordered) — retains previous behavior
    for (const key of ["r", "ins", "del"] as const) {
      for (const el of asArray(p[key])) {
        if (!el) continue;
        if (key === "r") {
          const text = textFromRunFXP(el);
          if (text.length)
            runs.push({
              text,
              type: "run",
              formatting:
                opts?.includeRunFormatting === false
                  ? {}
                  : formattingFromRunFXP(el, opts?.stylesResolver),
            });
          if (opts?.includeImages) {
            const refs = extractImageReferencesFromRunNode(el);
            if (refs.length) {
              const imageRuns = buildImageRuns(refs, opts?.imageMap, opts?.relationshipMap);
              runs.push(...imageRuns);
            }
          }
        } else if (key === "ins") {
          const text = textFromInsertionFXP(el);
          if (text.length) runs.push({ text, type: "insertion", formatting: {} });
        } else if (key === "del") {
          const text = textFromDeletionFXP(el);
          if (text.length) runs.push({ text, type: "deletion", formatting: {} });
        }
      }
    }
  }

  const formatting = paragraphFormattingFromPPrFXP(
    p,
    opts?.numberingResolver,
    opts?.listCounter,
    opts?.stylesResolver,
    !!opts?.includeFormatting
  );

  const merged = rawXmlMode ? runs : mergeAdjacentRunsFXP(runs);

  // Populate character offsets on every run so consumers can map text positions
  // back to the originating run without re-scanning.
  let offsetCursor = 0;
  for (const [runIndex, run] of merged.entries()) {
    run.offset = offsetCursor;
    run.id = `p:${index}:r:${runIndex}`;
    if (run.type !== "deletion" && run.revision !== "deletion") offsetCursor += run.text.length;
  }

  return {
    runs: merged,
    id: `p:${index}`,
    ...(opts?.includeComments ? { commentMarkers } : {}),
    index,
    xml: opts?.includeParagraphXml === false ? "" : (paragraphXml ?? ""),
    formatting,
    text: paragraphTextV2(merged),
    pPrXml,
  };
};

const createParagraphParseContext = (
  numberingXml: string | undefined,
  stylesXml: string | undefined,
  options: ParseOptions,
  sourceXml?: string
): ParagraphParseContext => {
  const numberingResolver = new NumberingResolverFXP(numberingXml);
  const listCounter = numberingXml ? new ListCounterFXP() : undefined;
  const stylesResolver = new StylesResolverFXP(stylesXml);
  return {
    numberingResolver,
    listCounter,
    stylesResolver,
    includeFormatting: !!options.includeFormatting,
    includeRunFormatting: options.includeRunFormatting !== false,
    includeImages: !!options.includeImages,
    includeMathML: !!options.includeMathML,
    includeParagraphXml: options.includeParagraphXml !== false,
    includeRawXml: !!options.includeRawXml,
    includeComments: !!options.includeComments,
    sourceXml,
    sourceCursor: 0,
    imageMap: options.assets?.images,
    relationshipMap: options.assets?.relationships,
  };
};

const parseParagraphSlice = (
  paragraphXml: string,
  index: number,
  context: ParagraphParseContext
): JxmlParagraph => {
  const parse = (): JxmlParagraph => {
    try {
      const orderedParsed = parserOrdered.parse(paragraphXml);
      const holder =
        Array.isArray(orderedParsed) &&
        orderedParsed.find((n: any) => n && typeof n === "object" && "p" in n);
      const orderedChildren = holder?.p;
      if (Array.isArray(orderedChildren)) {
        const pNode = preserveOrderChildrenToNode(orderedChildren);
        return paragraphToJsonFXP(pNode, index, paragraphXml, {
          numberingResolver: context.numberingResolver,
          listCounter: context.listCounter,
          stylesResolver: context.stylesResolver,
          includeFormatting: context.includeFormatting,
          includeRunFormatting: context.includeRunFormatting,
          includeImages: context.includeImages,
          includeMathML: context.includeMathML,
          includeParagraphXml: context.includeParagraphXml,
          includeRawXml: context.includeRawXml,
          includeComments: context.includeComments,
          orderedChildren,
          imageMap: context.imageMap,
          relationshipMap: context.relationshipMap,
        });
      }
      const parsed = parser.parse(paragraphXml);
      const pNode = parsed?.p ?? parsed;
      return paragraphToJsonFXP(pNode, index, paragraphXml, {
        numberingResolver: context.numberingResolver,
        listCounter: context.listCounter,
        stylesResolver: context.stylesResolver,
        includeFormatting: context.includeFormatting,
        includeRunFormatting: context.includeRunFormatting,
        includeImages: context.includeImages,
        includeMathML: context.includeMathML,
        includeParagraphXml: context.includeParagraphXml,
        includeRawXml: context.includeRawXml,
        includeComments: context.includeComments,
        imageMap: context.imageMap,
        relationshipMap: context.relationshipMap,
      });
    } catch (error) {
      // Flattening a field to its cached text would make its result look editable.
      if (context.includeComments || /<(?:[\w.-]+:)?fldSimple(?=[\s/>])/.test(paragraphXml))
        throw error;
      //If an error, return just the text
      const minimalText = (paragraphXml.match(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g) ?? [])
        .map((s) => s.replace(/^.*?>|<\/w:t>$/g, ""))
        .join("");

      return {
        runs: minimalText ? [{ text: minimalText, type: "run", formatting: {} }] : [],
        index,
        xml: context.includeParagraphXml ? paragraphXml : "",
        formatting: {},
        text: minimalText,
      };
    }
  };
  const paragraph = parse();
  if (context.includeRawXml && context.sourceXml) {
    const start = context.sourceXml.indexOf(paragraphXml, context.sourceCursor);
    if (start < 0) throw new Error("Cannot locate paragraph in source XML.");
    context.sourceCursor = start + paragraphXml.length;
    paragraph.source = { start, end: context.sourceCursor };
    for (const run of paragraph.runs) {
      if (run.source) run.source = { start: start + run.source.start, end: start + run.source.end };
    }
  }
  return paragraph;
};

export const documentToJsonFXP = (
  documentXml: string,
  numberingXml?: string,
  stylesXml?: string,
  options: ParseOptions = {}
): JxmlParagraph[] => {
  const context = createParagraphParseContext(numberingXml, stylesXml, options, documentXml);
  const paraXmls = sliceParagraphXmls(documentXml);
  const out: JxmlParagraph[] = new Array(paraXmls.length);

  for (let i = 0; i < paraXmls.length; i++) {
    const pXml = paraXmls[i];
    out[i] = parseParagraphSlice(pXml, i, context);
  }
  return out;
};

/* #endregion */

/* #region Block conversion (FXP) */

const tableToJsonFXP = (
  tblNode: any,
  index: number,
  tableXml: string,
  context: ParagraphParseContext,
  paragraphIndexRef: ParagraphIndexRef,
  paragraphCollector: JxmlParagraph[]
): JxmlTable => {
  const rows: JxmlTableRow[] = [];
  const rowXmls = sliceChildXmls(tableXml, "w:tr");
  const rowNodes = asArray(tblNode?.tr);
  const rowCount = Math.max(rowXmls.length, rowNodes.length);

  for (let r = 0; r < rowCount; r++) {
    const rowNode = rowNodes[r];
    const rowXml = rowXmls[r] ?? "";
    const cellXmls = sliceChildXmls(rowXml, "w:tc");
    const cellNodes = asArray(rowNode?.tc);
    const cellCount = Math.max(cellXmls.length, cellNodes.length);
    const cells: JxmlTableCell[] = [];

    for (let c = 0; c < cellCount; c++) {
      const cellNode = cellNodes[c];
      const cellXml = cellXmls[c] ?? "";
      const paragraphs: JxmlParagraph[] = [];
      const paraXmls = sliceParagraphXmls(cellXml);
      const paragraphNodes = asArray(cellNode?.p);
      const paraCount = Math.max(paraXmls.length, paragraphNodes.length);

      for (let pi = 0; pi < paraCount; pi++) {
        const pXml = paraXmls[pi];
        const pNode = paragraphNodes[pi];
        let para: JxmlParagraph | undefined;
        if (pXml) {
          para = parseParagraphSlice(pXml, paragraphIndexRef.value++, context);
        } else if (pNode) {
          para = paragraphToJsonFXP(pNode, paragraphIndexRef.value++, undefined, {
            numberingResolver: context.numberingResolver,
            listCounter: context.listCounter,
            stylesResolver: context.stylesResolver,
            includeFormatting: context.includeFormatting,
            includeRunFormatting: context.includeRunFormatting,
            includeImages: context.includeImages,
            includeMathML: context.includeMathML,
            includeParagraphXml: context.includeParagraphXml,
            includeComments: context.includeComments,
            imageMap: context.imageMap,
            relationshipMap: context.relationshipMap,
          });
        }
        if (!para) continue;
        paragraphs.push(para);
        paragraphCollector.push(para);
      }

      const tcPr = cellNode?.tcPr;
      const gridSpanVal = Number(attr(tcPr?.gridSpan, "val"));
      const vMergeRaw = tcPr?.vMerge != null ? attr(tcPr.vMerge, "val") : undefined;
      const vMergeNormalized =
        tcPr?.vMerge != null ? (vMergeRaw ?? "continue").toLowerCase() : undefined;
      const vMerge: JxmlTableCell["vMerge"] | undefined =
        vMergeNormalized === "restart" || vMergeNormalized === "continue"
          ? vMergeNormalized
          : undefined;
      const widthTwipsRaw = Number(attr(tcPr?.tcW, "w"));
      const widthTwips = Number.isFinite(widthTwipsRaw) ? widthTwipsRaw : undefined;

      cells.push({
        paragraphs,
        xml: cellXml,
        index: c,
        gridSpan: Number.isFinite(gridSpanVal) ? gridSpanVal : undefined,
        vMerge,
        widthTwips,
      });
    }

    rows.push({
      cells,
      xml: rowXml,
      index: r,
    });
  }

  const tblPr = tblNode?.tblPr;
  const styleId = attr(tblPr?.tblStyle, "val");

  return {
    blockType: "table",
    rows,
    xml: tableXml,
    index,
    styleId: styleId ?? undefined,
  };
};

export const documentToBlocksFXP = (
  documentXml: string,
  numberingXml?: string,
  stylesXml?: string,
  options: ParseOptions = {}
): JxmlBlock[] => {
  const context = createParagraphParseContext(numberingXml, stylesXml, options, documentXml);
  const blocks: JxmlBlock[] = [];
  const paragraphIndexRef: ParagraphIndexRef = { value: 0 };
  const paragraphCollector: JxmlParagraph[] = [];
  const blockSlices = sliceBlockXmls(documentXml);

  let tableCounter = 0;

  for (const slice of blockSlices) {
    if (slice.type === "paragraph") {
      const paragraph = parseParagraphSlice(slice.xml, paragraphIndexRef.value++, context);
      const block: JxmlParagraphBlock = { ...paragraph, blockType: "paragraph" };
      paragraphCollector.push(block);
      blocks.push(block);
    } else {
      let tblNode: any;
      try {
        const parsed = parser.parse(slice.xml);
        tblNode = parsed?.tbl ?? parsed;
      } catch {
        tblNode = {};
      }
      const table = tableToJsonFXP(
        tblNode,
        tableCounter++,
        slice.xml,
        context,
        paragraphIndexRef,
        paragraphCollector
      );
      blocks.push(table);
    }
  }

  return blocks;
};

/* #endregion */

/* #region Text utilities */
/** Exact current text; opaque runs retain their explicit jxon placeholders. */
export const paragraphTextV2 = (
  runs: JxmlRun[],
  { includeDeletions = false }: { includeDeletions?: boolean } = {}
): string =>
  runs
    .filter((run) => includeDeletions || (run.type !== "deletion" && run.revision !== "deletion"))
    .map((run) => run.text)
    .join("");

/* #endregion */

/* #region Search-Replace Parse Entrypoint */

/**
 * Extract documentXml, numberingXml, and stylesXml from a Flat OPC string using
 * pure string operations (no DOMParser → XMLSerializer round-trip).
 *
 * This guarantees that the returned XML strings are VERBATIM substrings of
 * `flatOpc`, which in turn guarantees that any `paragraph.xml` produced by
 * `documentToJsonFXP` is also a verbatim substring of `flatOpc` — a prerequisite
 * for the write-back string-replacement strategy used in search-replace.
 */
export const parseFlatOpcParts = (
  flatOpc: string,
  options: Pick<ParseOptions, "includeComments" | "includeImages"> = {}
): DocxXmlParts & {
  documentRelsXml?: string;
  mediaParts?: Map<string, { data: string; contentType?: string }>;
} => {
  const roots = parseXmlElements(flatOpc);
  if (roots.length !== 1 || roots[0].namespace !== PACKAGE_NS || roots[0].local !== "package")
    throw new Error("Expected a Flat OPC package.");
  const entries = roots[0].children.filter(
    (node) => node.namespace === PACKAGE_NS && node.local === "part"
  );
  const byName = new Map(
    entries.map((node) => [attribute(node, "name", PACKAGE_NS)?.replace(/^\/+/, ""), node])
  );
  const extract = (path: string) => {
    const data = byName
      .get(path)
      ?.children.find((node) => node.namespace === PACKAGE_NS && node.local === "xmlData");
    if (data?.children.length !== 1) return undefined;
    return flatOpc.slice(data.openEnd, data.end - `</${data.name}>`.length);
  };
  const documentXml = extract("word/document.xml");
  if (!documentXml) throw new Error("parseFlatOpcParts: /word/document.xml not found in Flat OPC.");
  const relsXml =
    options.includeComments || options.includeImages
      ? extract("word/_rels/document.xml.rels")
      : undefined;
  const relationships = relsXml ? parseRelationshipNodes(relsXml) : [];
  const commentPart = (suffix: string, fallback: string) => {
    const relation = relationships.find(
      (node) =>
        attr(node, "Type")?.endsWith(`/${suffix}`) && attr(node, "TargetMode") !== "External"
    );
    const path = relation
      ? resolveRelationshipTarget("word/document.xml", attr(relation, "Target"))
      : fallback;
    return path ? extract(path) : undefined;
  };
  const mediaParts = options.includeImages
    ? new Map<string, { data: string; contentType?: string }>()
    : undefined;
  if (mediaParts)
    for (const entry of entries) {
      const contentType = attribute(entry, "contentType", PACKAGE_NS);
      const name = attribute(entry, "name", PACKAGE_NS)?.replace(/^\/+/, "");
      const binary = entry.children.find(
        (node) => node.namespace === PACKAGE_NS && ["binaryData", "data"].includes(node.local)
      );
      if (name && contentType?.startsWith("image/") && binary)
        mediaParts.set(name, { data: binary.text.replace(/\s/g, ""), contentType });
    }
  return {
    documentXml,
    numberingXml: extract("word/numbering.xml"),
    stylesXml: extract("word/styles.xml"),
    ...(options.includeComments
      ? {
          commentsXml: commentPart("comments", "word/comments.xml"),
          commentsExtendedXml: commentPart("commentsExtended", "word/commentsExtended.xml"),
        }
      : {}),
    ...(options.includeImages ? { documentRelsXml: relsXml, mediaParts } : {}),
  };
};

/* #endregion */

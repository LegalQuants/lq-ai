import type {
  DocxXmlParts,
  JxmlBlock,
  JxmlComment,
  JxmlDocumentPoint,
  JxmlParagraph,
} from "./docxTypes";
import {
  attribute,
  descendants,
  isWord,
  parseXmlElements,
  WORD_NS,
  type XmlElement,
} from "./docxXml";
import { isIsoTimestamp } from "./docxTypes";

const W14_NS = "http://schemas.microsoft.com/office/word/2010/wordml";
const W15_NS = "http://schemas.microsoft.com/office/word/2012/wordml";
const namespaces = { w: WORD_NS, w14: W14_NS, w15: W15_NS };
const wordAttribute = (node: XmlElement, name: string) => attribute(node, name, node.namespace);
const paragraphsOf = (blocks: JxmlBlock[]) =>
  blocks.flatMap((block) =>
    block.blockType === "paragraph"
      ? [block]
      : block.rows.flatMap((row) => row.cells.flatMap((cell) => cell.paragraphs))
  );

/** Paragraph markers come from the main reader's exact text projection, including its placeholders. */
export const extractDocxComments = (
  parts: DocxXmlParts,
  paragraphs: JxmlParagraph[],
  parseBody: (xml: string) => JxmlBlock[]
): { comments: JxmlComment[]; warnings: string[] } => {
  const comments: JxmlComment[] = [];
  const warnings: string[] = [];
  const byParagraphId = new Map<string, string>();
  if (parts.commentsXml) {
    const roots = parseXmlElements(parts.commentsXml, namespaces);
    if (roots.length !== 1 || !isWord(roots[0], "comments"))
      throw new Error("Expected a Word comments part.");
    for (const node of roots[0].children.filter((child) => isWord(child, "comment"))) {
      const id = wordAttribute(node, "id");
      if (id === undefined || comments.some((comment) => comment.id === id))
        throw new Error("Missing or duplicate comment id.");
      const body = parseBody(parts.commentsXml.slice(node.start, node.end));
      const bodyParagraphs = paragraphsOf(body);
      for (const paragraph of bodyParagraphs) {
        paragraph.id = `comment:${id}:p:${paragraph.index}`;
        if (paragraph.source)
          paragraph.source = {
            start: paragraph.source.start + node.start,
            end: paragraph.source.end + node.start,
          };
        paragraph.runs.forEach((run, index) => {
          run.id = `${paragraph.id}:r:${index}`;
          if (run.source)
            run.source = { start: run.source.start + node.start, end: run.source.end + node.start };
        });
      }
      const lastParagraph = descendants(node.children)
        .filter((child) => isWord(child, "p"))
        .at(-1);
      const paraId = lastParagraph && attribute(lastParagraph, "paraId", W14_NS);
      if (paraId) byParagraphId.set(paraId, id);
      const date = wordAttribute(node, "date");
      if (date && !isIsoTimestamp(date)) warnings.push(`Comment ${id} has an invalid date.`);
      comments.push({
        id,
        body,
        text: bodyParagraphs.map((paragraph) => paragraph.text).join("\n"),
        author: wordAttribute(node, "author"),
        date: isIsoTimestamp(date) ? date : undefined,
        bodyMissing: false,
      });
    }
  }
  if (parts.commentsExtendedXml) {
    const roots = parseXmlElements(parts.commentsExtendedXml, namespaces);
    if (roots.length !== 1 || roots[0].namespace !== W15_NS || roots[0].local !== "commentsEx") {
      throw new Error("Expected a Word comment extensions part.");
    }
    for (const node of roots[0].children.filter(
      (child) => child.namespace === W15_NS && child.local === "commentEx"
    )) {
      const id = byParagraphId.get(attribute(node, "paraId", W15_NS) ?? "");
      const comment = comments.find((entry) => entry.id === id);
      if (!comment) {
        warnings.push("Comment extension has no matching comment body.");
        continue;
      }
      const parent = attribute(node, "paraIdParent", W15_NS);
      if (parent) {
        comment.parentId = byParagraphId.get(parent);
        if (!comment.parentId) warnings.push(`Comment ${comment.id} has an unknown parent.`);
      }
      const done = attribute(node, "done", W15_NS);
      comment.resolved = done === "1" || done === "true" || done === "on";
    }
  }
  const markers = new Map<
    string,
    {
      start?: JxmlDocumentPoint;
      end?: JxmlDocumentPoint;
      reference?: JxmlDocumentPoint;
      ambiguous?: boolean;
    }
  >();
  for (const paragraph of paragraphs) {
    for (const marker of paragraph.commentMarkers ?? []) {
      const points = markers.get(marker.id) ?? {};
      if (points[marker.kind]) {
        warnings.push(`Comment ${marker.id} has duplicate ${marker.kind} markers.`);
        points.ambiguous = true;
      }
      points[marker.kind] = {
        paragraphId: paragraph.id ?? `p:${paragraph.index}`,
        offset: marker.offset,
      };
      markers.set(marker.id, points);
    }
  }
  const paragraphPositions = new Map(
    paragraphs.map((paragraph, index) => [paragraph.id ?? `p:${paragraph.index}`, index])
  );
  for (const [id, points] of markers) {
    const existing = comments.find((comment) => comment.id === id);
    const comment: JxmlComment = existing ?? { id, body: [], text: "", bodyMissing: true };
    if (!existing) {
      comments.push(comment);
      warnings.push(`Comment ${id} has no body in this document.`);
    }
    if (points.ambiguous) continue;
    const start = points.start ?? points.end ?? points.reference;
    const end = points.end ?? points.start ?? points.reference;
    if (!start || !end) continue;
    const first = paragraphPositions.get(start.paragraphId);
    const last = paragraphPositions.get(end.paragraphId);
    if (first === undefined || last === undefined) continue;
    if (first > last || (first === last && start.offset > end.offset)) {
      warnings.push(`Comment ${id} has a reversed anchor.`);
      continue;
    }
    const text = paragraphs
      .slice(first, last + 1)
      .map((paragraph, index, selected) =>
        paragraph.text.slice(
          index === 0 ? start.offset : 0,
          index === selected.length - 1 ? end.offset : undefined
        )
      )
      .join("\n");
    comment.anchor = { start, end, text, kind: points.start && points.end ? "range" : "point" };
    if (!points.reference) warnings.push(`Comment ${id} has no reference marker.`);
  }
  for (const comment of comments) {
    if (!comment.parentId && !comment.anchor)
      warnings.push(`Comment ${comment.id} has no body anchor.`);
    const visited = new Set([comment.id]);
    let current = comment;
    while (current.parentId) {
      if (visited.has(current.parentId)) {
        warnings.push(`Comment ${comment.id} has a reply cycle.`);
        break;
      }
      visited.add(current.parentId);
      const parent = comments.find((entry) => entry.id === current.parentId);
      if (!parent) break;
      current = parent;
    }
  }
  return { comments, warnings };
};

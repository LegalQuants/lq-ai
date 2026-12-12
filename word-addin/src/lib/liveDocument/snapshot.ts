import type { JxmlComment } from "../docx/docxTypes";
import {
  type CommentedDocument,
  type DocumentParagraph,
  paragraphReferences,
} from "../docx/docxDocumentEdits";
import { assignParagraphIds } from "./modelDocument";

//* The open document as read, the step between the redline library's paragraphs and the
// model document: each paragraph gets the id the model will name it by (modelDocument.ts),
// its list reference and table cell, and the comment threads are placed on paragraphs.

/** The open document as read: paragraphs in order, with ids, and the comment threads. */
export type LiveDocumentSnapshot = {
  paragraphs: Array<{
    /** What the model calls the paragraph; kept while its text is unchanged. */
    id: string;
    index: number;
    text: string;
    /** The number Word shows for a list paragraph, with its parents: "§6.a.(i)". */
    ref?: string;
    /** The paragraph already holds tracked insertions or deletions. */
    revisions?: boolean;
    /** Set for a paragraph inside a table: which table (in document order), row and cell. */
    cell?: { table: number; row: number; cell: number };
  }>;
  /** One entry per comment thread, in the order Word stores them; replies sit under theirs. */
  comments?: SnapshotComment[];
  /** Comments that couldn't be read or placed. */
  commentWarnings?: string[];
};

export type SnapshotComment = {
  id: string;
  /** The paragraph the commented text starts in, and where it ends when that differs. */
  paragraph?: number;
  lastParagraph?: number;
  /** The commented text, clipped. Absent for a comment on a point. */
  quote?: string;
  author?: string;
  date?: string;
  text: string;
  resolved?: boolean;
  replies?: Array<{ author?: string; date?: string; text: string }>;
};

const QUOTE_CHARS = 500;

// The comment a reply chain starts from; a cycle (already warned about) stops at the reply.
const threadRootOf = (comment: JxmlComment, byId: Map<string, JxmlComment>) => {
  const seen = new Set([comment.id]);
  let root = comment;
  for (
    let parent = byId.get(root.parentId ?? "");
    parent;
    parent = byId.get(parent.parentId ?? "")
  ) {
    if (seen.has(parent.id)) break;
    seen.add(parent.id);
    root = parent;
  }
  return root;
};

const snapshotComments = (
  paragraphs: DocumentParagraph[],
  comments: JxmlComment[]
): SnapshotComment[] => {
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const positions = new Map(
    paragraphs.map((paragraph, index) => [paragraph.id ?? `p:${paragraph.index}`, index])
  );
  const replies = new Map<string, JxmlComment[]>();
  for (const comment of comments) {
    const root = threadRootOf(comment, byId);
    if (root !== comment) replies.set(root.id, [...(replies.get(root.id) ?? []), comment]);
  }
  const said = (comment: JxmlComment) => ({
    ...(comment.author ? { author: comment.author } : {}),
    ...(comment.date ? { date: comment.date } : {}),
    text: comment.text,
  });
  return comments
    .filter((comment) => threadRootOf(comment, byId) === comment)
    .map((comment) => {
      const { anchor } = comment;
      const first = anchor && positions.get(anchor.start.paragraphId);
      const last = anchor && positions.get(anchor.end.paragraphId);
      const thread = replies.get(comment.id);
      return {
        id: comment.id,
        ...(first !== undefined ? { paragraph: first } : {}),
        ...(last !== undefined && last !== first ? { lastParagraph: last } : {}),
        ...(anchor?.text
          ? {
              quote:
                anchor.text.length > QUOTE_CHARS
                  ? `${anchor.text.slice(0, QUOTE_CHARS - 1)}…`
                  : anchor.text,
            }
          : {}),
        ...said(comment),
        ...(comment.resolved ? { resolved: true } : {}),
        ...(thread ? { replies: thread.map(said) } : {}),
      };
    });
};

/**
 * The document as read. A paragraph still in `previous` (the snapshot the model has) keeps
 * its id there; a new one gets a new id.
 */
export const toLiveDocumentSnapshot = (
  paragraphs: DocumentParagraph[],
  commented: Pick<CommentedDocument, "comments" | "warnings"> = { comments: [], warnings: [] },
  previous?: LiveDocumentSnapshot
): LiveDocumentSnapshot => {
  const references = paragraphReferences(paragraphs);
  const comments = snapshotComments(paragraphs, commented.comments);
  const ids = assignParagraphIds(
    previous?.paragraphs ?? [],
    paragraphs.map((paragraph) => paragraph.text)
  );
  return {
    paragraphs: paragraphs.map((paragraph, index) => ({
      id: ids[index],
      index,
      text: paragraph.text,
      ...(references[index] ? { ref: references[index] } : {}),
      ...(paragraph.runs.some((run) => run.type === "insertion" || run.type === "deletion")
        ? { revisions: true }
        : {}),
      ...(paragraph.cell
        ? {
            cell: {
              table: paragraph.cell.table,
              row: paragraph.cell.row,
              cell: paragraph.cell.cell,
            },
          }
        : {}),
    })),
    ...(comments.length ? { comments } : {}),
    ...(commented.warnings.length ? { commentWarnings: commented.warnings } : {}),
  };
};

/** The snapshot of a document read with its comments, with ids carried over from `previous`. */
export const toCommentedSnapshot = (document: CommentedDocument, previous?: LiveDocumentSnapshot) =>
  toLiveDocumentSnapshot(document.paragraphs, document, previous);

import type { LiveDocumentSnapshot, SnapshotComment } from "./snapshot";

//* The open document as the model reads it. Each paragraph is a block with an id made from
// a hash of its text, so an edit can name the paragraph it means even after paragraphs
// above it were added or removed. Every request sends the whole model document.

/* #region Paragraph ids */

// FNV-1a, 32 bits, in base 36: at most 7 characters, and stable across sessions.
const hashText = (text: string) => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
};

// Past this many cells the middle of a comparison isn't aligned (it costs memory and
// time); its paragraphs are still matched by text, which only loses ids of repeated text.
const MAX_ALIGN_CELLS = 2_000_000;

/** Positions [in a, in b] of a longest common subsequence of a and b, in order. */
const commonSubsequence = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) => {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const pairs: [number, number][] = [];
  for (let i = 0; i < start; i++) pairs.push([i, i]);
  const n = endA - start;
  const m = endB - start;
  if (n > 0 && m > 0 && n * m <= MAX_ALIGN_CELLS) {
    // lengths[i][j]: the longest common subsequence of a[start + i..] and b[start + j..].
    const width = m + 1;
    const lengths = new Uint16Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        lengths[i * width + j] =
          a[start + i] === b[start + j]
            ? lengths[(i + 1) * width + j + 1] + 1
            : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[start + i] === b[start + j]) {
        pairs.push([start + i, start + j]);
        i++;
        j++;
      } else if (lengths[(i + 1) * width + j] >= lengths[i * width + j + 1]) i++;
      else j++;
    }
  }
  for (let k = 0; k < a.length - endA; k++) pairs.push([endA + k, endB + k]);
  return pairs;
};

/**
 * An id for each of `texts`, keeping the id a paragraph had in `previous` wherever the
 * paragraph is still there (in place, or moved). A new paragraph gets the hash of its text,
 * with ".2", ".3" and so on when that is taken: repeated text, an empty paragraph. An id
 * `previous` used is never given to different text.
 */
export const assignParagraphIds = (
  previous: ReadonlyArray<{ id: string; text: string }>,
  texts: ReadonlyArray<string>
): string[] => {
  const ids: (string | undefined)[] = new Array(texts.length);
  const matched = new Set<number>();
  const pairs = commonSubsequence(
    previous.map((paragraph) => paragraph.text),
    texts
  );
  for (const [i, j] of pairs) {
    ids[j] = previous[i].id;
    matched.add(i);
  }
  // A paragraph that moved: the same text, somewhere else.
  const unmatched = new Map<string, string[]>();
  previous.forEach((paragraph, i) => {
    if (!matched.has(i))
      unmatched.set(paragraph.text, [...(unmatched.get(paragraph.text) ?? []), paragraph.id]);
  });
  texts.forEach((text, j) => {
    if (ids[j] === undefined) ids[j] = unmatched.get(text)?.shift();
  });
  const used = new Set([...previous.map((paragraph) => paragraph.id), ...ids]);
  return texts.map((text, j) => {
    const existing = ids[j];
    if (existing !== undefined) return existing;
    const base = hashText(text);
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}.${n}`;
    used.add(id);
    return id;
  });
};

/* #endregion */

/* #region The model's document */

export type TableCell = { table: number; row: number; cell: number };

/** A paragraph as the model sees it. Its position is its place in the list. */
export type ModelBlock = {
  id: string;
  text: string;
  ref?: string;
  revisions?: boolean;
  cell?: TableCell;
};
export type ModelComment = Omit<SnapshotComment, "paragraph" | "lastParagraph"> & {
  paragraph?: string;
  lastParagraph?: string;
};
export type ModelDocument = {
  blocks: ModelBlock[];
  comments?: ModelComment[];
  commentWarnings?: string[];
};

/** The snapshot as the model reads it: paragraphs and comments by id instead of index. */
export const toModelDocument = (snapshot: LiveDocumentSnapshot): ModelDocument => {
  const idAt = (index: number | undefined) =>
    index === undefined ? undefined : snapshot.paragraphs[index]?.id;
  const comments = snapshot.comments?.map(({ paragraph, lastParagraph, ...comment }) => {
    const first = idAt(paragraph);
    const last = idAt(lastParagraph);
    return {
      ...comment,
      ...(first !== undefined ? { paragraph: first } : {}),
      ...(last !== undefined ? { lastParagraph: last } : {}),
    };
  });
  return {
    blocks: snapshot.paragraphs.map(({ id, text, ref, revisions, cell }) => ({
      id,
      text,
      ...(ref !== undefined ? { ref } : {}),
      ...(revisions ? { revisions } : {}),
      ...(cell ? { cell } : {}),
    })),
    ...(comments?.length ? { comments } : {}),
    ...(snapshot.commentWarnings?.length ? { commentWarnings: snapshot.commentWarnings } : {}),
  };
};

/* #endregion */

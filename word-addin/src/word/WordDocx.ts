/* eslint-disable office-addins/load-object-before-read, office-addins/call-sync-before-read --
   getOoxml() returns a ClientResult, whose `value` is read after context.sync() and has no
   load(); parentTableOrNullObject is a proxy that is loaded before the sync. The plugin
   reports both as reads before a load. */
import {
  asIsoTimestamp,
  type DocxXmlParts,
  type JxmlDocument,
  type JxmlParagraph,
  type ParseOptions,
  type WordSelection,
} from "../lib/docx/docxTypes";
import { parseFlatOpcParts, parseFlatOpcToDocument } from "../lib/docx/DocxToJson";
import {
  type CommentedDocument,
  type DocumentOperation,
  editDocumentXml,
  editDocumentXmlInOrder,
  type InOrderEditResult,
  readDocumentWithComments,
} from "../lib/docx/docxDocumentEdits";
import { replaceFlatOpcPart } from "../lib/docx/flatOpc";
import { createRevisionIds, type TrackedRevision } from "../lib/docx/docxTrackedEdits";

//* The Word adapter: every read of the body's OOXML and every write of it. A write goes
// through editActiveWordBody, which owns the Word.run, the revision (author, date and ids)
// and putting document.xml back into the package; what changes is a pure function in
// src/lib/docx/ that takes the parts and the revision and returns the new document.xml.
// Nothing else in the add-in calls insertOoxml.

/** Now, to the second, as Word writes revision dates. */
const revisionDate = () => asIsoTimestamp(`${new Date().toISOString().slice(0, 19)}Z`);

/* #region Reading */

// Word can defer a callback or a sync until after a protected request was denied.
function requireAccess(canAccess?: () => boolean) {
  if (canAccess && !canAccess()) throw new Error("The sign-in session changed.");
}

/** The body as the Flat OPC package getOoxml returns. Read-only, so it never flushes an open comment editor. */
const readActiveWordPackage = async (canAccess?: () => boolean): Promise<string> =>
  Word.run(async (context) => {
    requireAccess(canAccess);
    const ooxml = context.document.body.getOoxml();
    await context.sync();
    requireAccess(canAccess);
    if (!ooxml.value) throw new Error("Word.getOoxml returned empty string.");
    return ooxml.value;
  });

/** Read-only: comment bodies and reply metadata are included only when explicitly requested. */
export const parseActiveWordToDocument = async (
  options: ParseOptions = {}
): Promise<JxmlDocument> => parseFlatOpcToDocument(await readActiveWordPackage(), options);

export const parseActiveWordToParagraphs = async (
  options: ParseOptions = {}
): Promise<JxmlParagraph[]> => (await parseActiveWordToDocument(options)).paragraphs;

/**
 * The body's paragraphs in the projection `editActiveWordDocument` addresses them by, and the
 * comments on them (from the comment parts the body's OOXML carries).
 */
export const readActiveWordForEditing = async (
  canAccess?: () => boolean
): Promise<CommentedDocument> =>
  readDocumentWithComments(
    parseFlatOpcParts(await readActiveWordPackage(canAccess), { includeComments: true })
  );

// The paragraphs from the start of the body through the whole of `paragraph`; one fewer than
// their count is its index. Counting to the selection's start instead goes wrong when the
// selection starts at the beginning of a paragraph: that point is also the end of the one
// before, so the range stops there and the index comes out one short.
const paragraphsThrough = (context: Word.RequestContext, paragraph: Word.Paragraph) => {
  const paragraphs = context.document.body
    .getRange("Start")
    .expandTo(paragraph.getRange("Whole")).paragraphs;
  paragraphs.load("items");
  return paragraphs;
};

// Word's search takes at most 255 characters, and treats ^ as the start of a special code.
const WORD_SEARCH_LIMIT = 255;

/**
 * The selection pinned for an edit: its text, the paragraphs it starts and ends in (counted
 * as `readActiveWordForEditing` counts them, table cells included), whether each end is in a
 * table, and, for a selection inside one paragraph, which match of its text it is. Read-only,
 * so it never flushes an open comment editor; a selection outside the body throws.
 */
export const readActiveWordSelectionAnchor = async (
  canAccess?: () => boolean
): Promise<WordSelection> =>
  Word.run(async (context) => {
    requireAccess(canAccess);
    const selection = context.document.getSelection();
    selection.load("text");
    const firstParagraph = selection.paragraphs.getFirst();
    const lastParagraph = selection.paragraphs.getLast();
    const toStart = paragraphsThrough(context, firstParagraph);
    const toEnd = paragraphsThrough(context, lastParagraph);
    const firstTable = firstParagraph.parentTableOrNullObject;
    const lastTable = lastParagraph.parentTableOrNullObject;
    firstTable.load("isNullObject");
    lastTable.load("isNullObject");
    try {
      await context.sync();
    } catch {
      throw new Error("The selection isn't in the body of the document.");
    }
    requireAccess(canAccess);
    // Selecting a whole paragraph takes its mark too.
    const text = selection.text.replace(/[\r\n]+$/, "");
    const anchor: WordSelection = {
      text,
      first: toStart.items.length - 1,
      last: toEnd.items.length - 1,
      firstInTable: !firstTable.isNullObject,
      lastInTable: !lastTable.isNullObject,
    };
    if (!text.trim() || /[\r\n]/.test(text) || text.length > WORD_SEARCH_LIMIT) return anchor;
    if (anchor.first !== anchor.last) return anchor;
    const matches = firstParagraph.search(text.replace(/\^/g, "^^"), { matchCase: true });
    matches.load("items");
    await context.sync();
    requireAccess(canAccess);
    const relations = matches.items.map((match) => match.compareLocationWith(selection));
    await context.sync();
    requireAccess(canAccess);
    // "InsideStart" when the selection also took the paragraph mark.
    const at = relations.findIndex((relation) => relation.value === "Equal");
    const index =
      at !== -1 ? at : relations.findIndex((relation) => relation.value === "InsideStart");
    return index === -1 ? anchor : { ...anchor, occurrence: index + 1 };
  });

/** Calls `onChange` whenever the user moves the selection in Word; returns the unsubscribe. */
export const watchWordSelection = (onChange: () => void): (() => void) => {
  const handler = () => onChange();
  Office.context.document.addHandlerAsync(Office.EventType.DocumentSelectionChanged, handler);
  return () =>
    Office.context.document.removeHandlerAsync(Office.EventType.DocumentSelectionChanged, {
      handler,
    });
};

/* #endregion */

/* #region Writing */

/** Who a revision is by when the caller has no signed-in user to name. */
export const DEFAULT_REVISION_AUTHOR = "LQ.AI";

/** A sync or tracking restoration failed after insertOoxml was queued. */
type TrackingMode = Word.Document["changeTrackingMode"];

class UnverifiedWrite extends Error {
  constructor(readonly originalMode: TrackingMode) {
    super("Check the document and tracking mode in Word.");
  }
}

/** Read the host's mode in a fresh context. A failed sync can leave the old proxy optimistic. */
export const readTrackingMode = (canAccess: () => boolean): Promise<TrackingMode> =>
  Word.run(async (context) => {
    requireAccess(canAccess);
    context.document.load("changeTrackingMode");
    await context.sync();
    requireAccess(canAccess);
    return context.document.changeTrackingMode;
  });

/** The edit a write makes: the new document.xml, or undefined to leave the document alone. */
export type BodyEdit = (parts: DocxXmlParts, revision: TrackedRevision) => string | undefined;

/**
 * Reads the body, gives its parts and a revision by `author` to `edit`, and writes the
 * document.xml it returns back over the body, within a Word.run. The sync points do not lock
 * out other editors. Tracking is off for the write so only the revisions `edit` made are recorded.
 * We request restoration even if the write fails. The revision's ids start above every id in
 * the package, and its date is to the second, as Word writes them. Returns whether it wrote.
 */
export const editActiveWordBody = async (
  author: string,
  edit: BodyEdit,
  canAccess?: () => boolean
): Promise<boolean> => {
  let queuedWithMode: TrackingMode | undefined;
  try {
    return await Word.run(async (context) => {
      requireAccess(canAccess);
      const ooxml = context.document.body.getOoxml();
      context.document.load("changeTrackingMode");
      await context.sync();
      requireAccess(canAccess);
      const flatOpc = ooxml.value;
      if (!flatOpc) throw new Error("Word.getOoxml returned empty string.");
      const parts = parseFlatOpcParts(flatOpc);
      const revision: TrackedRevision = {
        author: author.trim() || DEFAULT_REVISION_AUTHOR,
        date: revisionDate(),
        ids: createRevisionIds(flatOpc),
      };
      const documentXml = edit(parts, revision);
      if (documentXml === undefined || documentXml === parts.documentXml) return false;
      const updated = replaceFlatOpcPart(flatOpc, "word/document.xml", documentXml);
      requireAccess(canAccess);
      const originalMode = context.document.changeTrackingMode;
      context.document.changeTrackingMode = Word.ChangeTrackingMode.off;
      try {
        requireAccess(canAccess);
        context.document.body.insertOoxml(updated, Word.InsertLocation.replace);
        queuedWithMode = originalMode;
        await context.sync();
      } finally {
        // Restoring the user’s setting is mandatory even after access expires.
        context.document.changeTrackingMode = originalMode;
        await context.sync();
      }
      requireAccess(canAccess);
      return true;
    });
  } catch (failure) {
    if (queuedWithMode !== undefined) throw new UnverifiedWrite(queuedWithMode);
    throw failure;
  }
};

/**
 * Applies the operations to the body as tracked changes by `author`. `expectedTexts` is each
 * paragraph's text as the caller last read it; if the document has changed since, nothing is
 * written.
 */
export const editActiveWordDocument = async (
  operations: DocumentOperation[],
  author: string,
  expectedTexts: string[]
): Promise<boolean> =>
  // False when the edit left the document as it was, so nothing was written.
  editActiveWordBody(author, ({ documentXml }, revision) =>
    editDocumentXml(documentXml, operations, revision, expectedTexts)
  );

/**
 * Makes the operations one after another in one write, as tracked changes by `author`
 * (editDocumentXmlInOrder): each against the text the earlier ones left, and one that can't
 * be made is left out rather than stopping the rest. `operations` are addressed to
 * `expectedTexts`, the paragraphs as the caller last read them. Writes nothing when none of
 * them can be made; `wrote` says whether anything was written.
 */
export const editActiveWordDocumentInOrder = async (
  operations: DocumentOperation[],
  author: string,
  expectedTexts: string[],
  canWrite: () => boolean = () => true
): Promise<
  Omit<InOrderEditResult, "documentXml"> &
    (
      | { wrote: boolean; uncertain?: false }
      | { wrote: true; uncertain: true; originalMode: TrackingMode }
    )
> => {
  let result: Omit<InOrderEditResult, "documentXml"> = {
    applied: [],
    failed: [],
    texts: expectedTexts,
  };
  try {
    const edit: BodyEdit = ({ documentXml }, revision) => {
      const { documentXml: updated, ...outcome } = editDocumentXmlInOrder(
        documentXml,
        operations,
        revision,
        expectedTexts
      );
      result = outcome;
      return outcome.applied.length ? updated : undefined;
    };
    const wrote = await editActiveWordBody(author, edit, canWrite);
    return { ...result, wrote };
  } catch (failure) {
    if (failure instanceof UnverifiedWrite)
      return { ...result, wrote: true, uncertain: true, originalMode: failure.originalMode };
    throw failure;
  }
};

/* #endregion */

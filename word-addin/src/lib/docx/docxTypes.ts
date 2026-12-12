declare const isoTimestampBrand: unique symbol;

/** An ISO 8601 instant, checked by asIsoTimestamp. */
export type IsoTimestamp = string & { [isoTimestampBrand]: true };

/** True for strings that parse as a real instant. */
export const isIsoTimestamp = (value: unknown): value is IsoTimestamp =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value) &&
  !Number.isNaN(Date.parse(value));

/** The value as an IsoTimestamp, or an error when it isn't one. */
export const asIsoTimestamp = (value: string): IsoTimestamp => {
  if (!isIsoTimestamp(value)) throw new Error(`Invalid IsoTimestamp: ${value}`);
  return value;
};

export type JxmlRunType =
  "run" | "insertion" | "deletion" | "image" | "math" | "field" | "altContent" | "object";

export type JxmlImage = {
  relationshipId: string;
  embedRelationshipId?: string;
  target?: string;
  filename?: string;
  contentType?: string;
  data?: string;
  targetMode?: string;
  altText?: string;
  name?: string;
  title?: string;
  widthEmu?: number;
  heightEmu?: number;
  isInline?: boolean;
  linkRelationshipId?: string;
  linkTarget?: string;
};

export type JxmlMath = {
  omml: string;
  display?: boolean;
};

export type JxmlRun = {
  /** Snapshot-local identifier, including its paragraph and run indices. */
  id?: string;
  text: string;
  type: JxmlRunType;
  /** Revision state for opaque runs; text also carries its revision state in type. */
  revision?: "insertion" | "deletion";
  formatting: {
    underlined?: boolean;
    strikethrough?: boolean;
    subscript?: boolean;
    superscript?: boolean;
  };
  /** UTF-16 offset in current paragraph text. Deletions contribute zero characters. */
  offset?: number;
  /** XML character locations, when includeRawXml is enabled. */
  source?: JxmlSource;
  image?: JxmlImage;
  math?: JxmlMath;
  /** Full raw XML of the run element (e.g. <w:r>...</w:r>). Set when includeRawXml is true. */
  rawXml?: string;
  /** Raw <w:rPr>...</w:rPr> XML for run properties. Set when includeRawXml is true. */
  rPrXml?: string;
  hyperlinkRelId?: string;
  hyperlinkAnchor?: string;
};
export type RunFormattingInfo = Pick<
  JxmlRun["formatting"],
  "underlined" | "strikethrough" | "subscript" | "superscript"
>;

export type JxmlParagraphFormatting = {
  /** The list label Word displays, e.g. "6." or "(i)", when numbering.xml was given. */
  numbering?: string;
  /** The list (w:numId) and level (w:ilvl) the label belongs to, set with `numbering`. */
  numberingId?: number;
  numberingLevel?: number;
  lineSpacing?: number;
  lineRule?: "auto" | "exact" | "atLeast";
  spacingBefore?: number;
  spacingAfter?: number;
  marginTop?: number;
  marginBottom?: number;
  indentLeft?: number;
  indentRight?: number;
  firstLineIndent?: number;
  hangingIndent?: number;
  alignment?: "left" | "right" | "center" | "both" | "distribute" | "justify";
  styleId?: string;
  styleName?: string;
};

export type JxmlParagraph = {
  id?: string;
  runs: JxmlRun[];
  xml: string;
  formatting: JxmlParagraphFormatting;
  text: string;
  index: number;
  pPrXml?: string;
  source?: JxmlSource;
  /** Structural references only; full bodies and threads belong to JxmlDocument.comments. */
  commentMarkers?: JxmlCommentMarker[];
};

export type JxmlParagraphBlock = JxmlParagraph & { blockType: "paragraph" };

export type JxmlTableCell = {
  paragraphs: JxmlParagraph[];
  xml: string;
  index: number;
  gridSpan?: number;
  vMerge?: "restart" | "continue";
  widthTwips?: number;
};

export type JxmlTableRow = {
  cells: JxmlTableCell[];
  xml: string;
  index: number;
};

export type JxmlTable = {
  blockType: "table";
  rows: JxmlTableRow[];
  xml: string;
  index: number;
  styleId?: string;
};

export type JxmlBlock = JxmlParagraphBlock | JxmlTable;

export type ImageRelationshipData = {
  relationshipId: string;
  target?: string;
  filename?: string;
  contentType?: string;
  data?: string;
  targetMode?: string;
  isExternal?: boolean;
  linkTarget?: string;
};

export type RelationshipInfo = {
  type?: string;
  target?: string;
  targetMode?: string;
};

export type ParseOptions = {
  /** Extract comment markers and, for document entrypoints, comment bodies/threads. Default: false. */
  includeComments?: boolean;
  /** If true, parse spacing/indents/alignment. Numbering is always parsed. */
  includeFormatting?: boolean;
  /** If true, include image runs with base64 payloads when available. */
  includeImages?: boolean;
  /** If true, include OMML runs. */
  includeMathML?: boolean;
  /** If false, skip run-level formatting extraction for speed. Default: true. */
  includeRunFormatting?: boolean;
  /** If false, do not retain raw paragraph XML in paragraph results. Default: true. */
  includeParagraphXml?: boolean;
  /** Retain run/property XML and source locations. Disables run merging. Default: false. */
  includeRawXml?: boolean;
  /** Internal asset map populated by parseDocxToParagraphs/parseActiveWordToParagraphs. */
  assets?: {
    images?: Map<string, ImageRelationshipData>;
    relationships?: Map<string, RelationshipInfo>;
  };
};

export type JxmlSource = { start: number; end: number };
export type JxmlDocumentPoint = { paragraphId: string; offset: number };
export type JxmlCommentMarker = {
  id: string;
  kind: "start" | "end" | "reference";
  offset: number;
};
export type JxmlCommentAnchor = {
  start: JxmlDocumentPoint;
  end: JxmlDocumentPoint;
  text: string;
  kind: "range" | "point";
};
export type JxmlComment = {
  id: string;
  body: JxmlBlock[];
  text: string;
  author?: string;
  date?: IsoTimestamp;
  parentId?: string;
  resolved?: boolean;
  anchor?: JxmlCommentAnchor;
  bodyMissing: boolean;
};
export type DocxXmlParts = {
  documentXml: string;
  numberingXml?: string;
  stylesXml?: string;
  commentsXml?: string;
  commentsExtendedXml?: string;
};
export type JxmlDocument = {
  blocks: JxmlBlock[];
  paragraphs: JxmlParagraph[];
  comments: JxmlComment[];
  warnings: string[];
};

/** What the Word adapter reads of the selection (readActiveWordSelectionAnchor in WordDocx.ts). */
export type WordSelection = {
  /** As Word gives it, without a trailing paragraph mark. */
  text: string;
  /** The paragraphs it starts and ends in, counted as readDocumentParagraphs counts them. */
  first: number;
  last: number;
  firstInTable: boolean;
  lastInTable: boolean;
  /** Which match of `text` in its paragraph is the selected one, when Word could search for it. */
  occurrence?: number;
};

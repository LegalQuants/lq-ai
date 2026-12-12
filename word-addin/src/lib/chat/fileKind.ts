// What a file is, for deciding how to read it and how to show it. The extension
// comes first because browsers leave `type` empty for formats they don't know
// (.md is the usual one) and report a generic type for others.

export type FileKind = "docx" | "pdf" | "pptx" | "markdown" | "xml" | "text" | "image" | "other";

type Named = { name: string; type?: string };

const extensionOf = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
};

const byExtension: Record<string, FileKind> = {
  docx: "docx",
  pdf: "pdf",
  pptx: "pptx",
  md: "markdown",
  markdown: "markdown",
  xml: "xml",
  txt: "text",
  json: "text",
  csv: "text",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  png: "image",
};

export const fileKindOf = ({ name, type = "" }: Named): FileKind => {
  const fromName = byExtension[extensionOf(name)];
  if (fromName) return fromName;
  const mime = type.toLowerCase();
  if (mime === "application/pdf") return "pdf";
  if (mime.includes("wordprocessingml.document")) return "docx";
  if (mime.includes("presentationml.presentation")) return "pptx";
  if (mime === "text/markdown") return "markdown";
  if (mime.endsWith("/xml") || mime.endsWith("+xml")) return "xml";
  if (mime.startsWith("image/") && /jpeg|gif|png/.test(mime)) return "image";
  if (mime.startsWith("text/")) return "text";
  return "other";
};

/** The MIME type to show an image or a PDF under, when the file didn't say. */
export const mimeTypeOf = ({ name, type = "" }: Named) => {
  if (type) return type;
  const extension = extensionOf(name);
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  if (extension === "gif") return "image/gif";
  if (extension === "png") return "image/png";
  if (extension === "pdf") return "application/pdf";
  return "application/octet-stream";
};

// The kinds SFilePreview has a viewer for. The rest show a placeholder, so a parent can
// leave them unclickable.
const PREVIEWABLE: ReadonlySet<FileKind> = new Set(["docx", "pdf", "markdown", "xml", "image"]);

export const isPreviewable = (kind: FileKind) => PREVIEWABLE.has(kind);

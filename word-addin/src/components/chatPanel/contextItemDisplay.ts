import { Icon } from "@/components/Icon";
import { fileKindOf } from "@/lib/chat/fileKind";
import type { ContextItem } from "@/components/chatPanel/chatPanelTypes";

// How a context item looks wherever it is listed: the thread, the card at the top
// of it, and the + menu.

export const iconFor = (item: ContextItem) => {
  // A file's name is a better guide than its MIME type, which browsers often leave blank.
  const kind = fileKindOf({ name: item.label, type: item.mimeType });
  if (kind === "pdf") return Icon.FilePdf;
  if (kind === "docx") return Icon.FileDocx;
  if (kind === "xml") return Icon.FileXml;
  const type = item.mimeType ?? "";
  if (type.includes("pdf")) return Icon.FilePdf;
  if (type.includes("wordprocessingml") || type.includes("msword")) return Icon.FileDocx;
  if (type.includes("spreadsheetml") || type.includes("ms-excel")) return Icon.FileXlsx;
  if (type.includes("xml")) return Icon.FileXml;
  return Icon.File;
};

export const formatTokens = (tokens: number) =>
  tokens >= 1000 ? `${(tokens / 1000).toFixed(tokens >= 10000 ? 0 : 1)}k` : `${tokens}`;

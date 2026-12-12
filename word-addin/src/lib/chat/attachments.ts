// Rules for files added to a chat. Pure, so the limits can be tested without a
// browser: the drop area, the + picker and paste all funnel through checkFiles.

export type AttachmentPolicy = {
  /**
   * Takes one file to wherever the parent keeps chat files, and resolves with the id
   * the parent knows it by. If the server doesn't hold the file, `text` is what the
   * model will read; it is sent with each message. The chat panel only calls this;
   * it never stores a file itself. Aborted when the user removes the chip mid-upload.
   */
  upload: (file: File, signal: AbortSignal) => Promise<AttachmentResult>;
  /**
   * The user removed a file that had finished uploading, or cleared the chat: the parent can
   * let go of what `upload` stored under this id. Also called for an upload that finished
   * after the user had already removed its chip.
   */
  remove?: (id: string) => void;
  /**
   * What may be added: MIME types ("application/pdf"), type prefixes ("image/*")
   * and extensions (".docx"). Anything goes when omitted.
   */
  accept?: ReadonlyArray<string>;
  /** Per file, in bytes. */
  maxSize?: number;
  /** In total across the chat, not per drop. */
  maxFiles?: number;
};

export type AttachmentResult = {
  id: string;
  tokens?: number;
  /** The text the model reads, for files the server doesn't hold. */
  text?: string;
  /** A second line for the chip, e.g. that the model can't read this kind of file. */
  detail?: string;
};

export const DEFAULT_MAX_FILE_SIZE = 20 * 1024 * 1024;
export const DEFAULT_MAX_FILES = 10;

type FileLike = { name: string; type: string; size: number };

/** True when the file is allowed by `accept`. A type or an extension is enough. */
export const matchesAccept = (
  file: Pick<FileLike, "name" | "type">,
  accept?: ReadonlyArray<string>
) => {
  if (!accept || accept.length === 0) return true;
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return accept.some((rule) => {
    const wanted = rule.trim().toLowerCase();
    if (wanted.startsWith(".")) return name.endsWith(wanted);
    if (wanted.endsWith("/*")) return type.startsWith(wanted.slice(0, -1));
    return type === wanted;
  });
};

const formatSize = (bytes: number) => {
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${Number(mb.toFixed(1))} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

/** A line for the user about the limits, e.g. under the drop overlay. */
export const describePolicy = (
  policy: Pick<AttachmentPolicy, "accept" | "maxSize" | "maxFiles">
) => {
  const kinds = policy.accept?.length ? policy.accept.join(", ") : "any file type";
  const size = formatSize(policy.maxSize ?? DEFAULT_MAX_FILE_SIZE);
  return `${kinds}, up to ${size} each`;
};

export type FileCheck = {
  accepted: File[];
  /** One readable sentence per refused file. */
  problems: string[];
};

/**
 * Splits a batch into what may be added and what may not, saying why. The count
 * limit is across the whole chat, so `alreadyHave` is how many are in it now;
 * files over the limit are refused from the end of the batch.
 */
export const checkFiles = (
  files: ReadonlyArray<File>,
  policy: Pick<AttachmentPolicy, "accept" | "maxSize" | "maxFiles">,
  alreadyHave: number
): FileCheck => {
  const maxSize = policy.maxSize ?? DEFAULT_MAX_FILE_SIZE;
  const maxFiles = policy.maxFiles ?? DEFAULT_MAX_FILES;
  const accepted: File[] = [];
  const problems: string[] = [];

  for (const file of files) {
    // A folder dragged in arrives as a zero-byte "file" with no type.
    if (file.size === 0) {
      problems.push(`${file.name} is empty, or is a folder, so it wasn't added.`);
    } else if (!matchesAccept(file, policy.accept)) {
      problems.push(`${file.name} isn't a type this chat accepts (${policy.accept?.join(", ")}).`);
    } else if (file.size > maxSize) {
      problems.push(
        `${file.name} is ${formatSize(file.size)}, over the ${formatSize(maxSize)} limit.`
      );
    } else if (alreadyHave + accepted.length >= maxFiles) {
      problems.push(`${file.name} wasn't added: a chat holds at most ${maxFiles} files.`);
    } else {
      accepted.push(file);
    }
  }
  return { accepted, problems };
};

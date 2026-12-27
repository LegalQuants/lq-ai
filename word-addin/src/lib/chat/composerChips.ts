import type { ComposerChip, SentChip } from "@/lib/chat/chatTypes";

// A composer chip travels inside the message text as one tag, so it stays with the message
// it was sent with and the thread can show it again as a chip:
//
//   <context label="§6.a.(i) · the fastening member" kind="selection" paragraph="12">the fastening member</context>
//
// The model reads the attributes and the text; the label is what the user saw.

const escapeText = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = (value: string) => escapeText(value).replace(/"/g, "&quot;");
const unescapeXml = (text: string) =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

// An attribute name the tag can carry: plain words, so nothing can break out of the tag.
const isAttributeName = (name: string) => /^[a-z][a-zA-Z0-9-]*$/.test(name);

export const chipToTag = (chip: ComposerChip): string => {
  const attributes = { label: chip.label, ...chip.attributes };
  const attributeXml = Object.entries(attributes)
    .filter(([name]) => isAttributeName(name))
    .map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`)
    .join("");
  return `<context${attributeXml}>${escapeText(chip.text)}</context>`;
};

/** The message text with the chips' tags before what the user typed, one per line. */
export const withChips = (text: string, chips: ReadonlyArray<ComposerChip>) =>
  [...chips.map(chipToTag), text].join("\n");

const TAG = /<context((?:\s+[a-zA-Z][a-zA-Z0-9-]*="[^"]*")*)>([\s\S]*?)<\/context>\n?/g;
const ATTRIBUTE = /([a-zA-Z][a-zA-Z0-9-]*)="([^"]*)"/g;

/** A sent message split back into its chips and the text the user typed. */
export const splitChips = (message: string): { chips: SentChip[]; text: string } => {
  const chips: SentChip[] = [];
  const text = message.replace(TAG, (_match, attributeXml: string, body: string) => {
    const attributes: Record<string, string> = {};
    for (const [, name, value] of attributeXml.matchAll(ATTRIBUTE))
      attributes[name] = unescapeXml(value);
    const { label = "", ...rest } = attributes;
    chips.push({ label, attributes: rest, text: unescapeXml(body) });
    return "";
  });
  return { chips, text };
};

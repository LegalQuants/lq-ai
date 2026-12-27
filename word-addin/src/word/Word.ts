import { occurrencesOf } from "@/lib/docx/docxDocumentEdits";

type ReplacementTarget = { find: string; occurrence?: number; expected: string };

const ambiguous = "Word could not confirm the exact match. Review the paragraph before applying.";

/** Select a pending replacement by its literal, one-based occurrence in the expected paragraph.
 * Other changes use unique context within that paragraph or show the paragraph as a whole. */
export const scrollToParagraph = async (
  index: number,
  target: ReplacementTarget | string[],
  canAccess: () => boolean
) => {
  if (!Number.isInteger(index) || index < 0) return;
  await Word.run(async (context) => {
    if (!canAccess()) return;
    const paragraphs = context.document.body.paragraphs;
    paragraphs.load("items");
    await context.sync();
    if (!canAccess()) return;
    const paragraph = paragraphs.items[index];
    if (!paragraph) throw new Error(ambiguous);

    if (!Array.isArray(target)) {
      const { find, occurrence, expected } = target;
      const count = occurrencesOf(expected, find).length;
      if (occurrence === undefined && count > 1)
        throw new Error("This change affects multiple matches. Review the whole paragraph.");
      const literal = find.replace(/\^/g, "^^");
      if (!count || literal.length > 255 || /[\r\n]/.test(literal)) throw new Error(ambiguous);
      paragraph.load("text");
      const matches = paragraph.search(literal, { matchCase: true });
      matches.load("items/text");
      await context.sync();
      if (!canAccess()) return;
      const match = matches.items[(occurrence ?? 1) - 1];
      if (
        paragraph.text !== expected ||
        matches.items.length !== count ||
        matches.items.some((item) => item.text !== find) ||
        !match
      )
        throw new Error(ambiguous);
      match.select();
      await context.sync();
      return;
    }

    const searches = target
      .map((text) => text.trim().replace(/\^/g, "^^"))
      .filter((literal) => literal && literal.length <= 255)
      .map((literal) => {
        const matches = paragraph.search(literal, { matchCase: true });
        matches.load("items");
        return matches;
      });
    await context.sync();
    if (!canAccess()) return;
    const unique = searches.find((matches) => matches.items.length === 1);
    if (unique) unique.items[0].select();
    else paragraph.select();
    await context.sync();
  });
};

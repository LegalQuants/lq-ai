//* Word calls that work through Word's own paragraph, search and selection objects. OOXML
// reads and writes are in WordDocx.ts (editActiveWordBody).

/**
 * Scrolls Word to paragraph `index` (counted as the body's paragraphs, table cells included)
 * and selects the first of `text` found in it, then the first found anywhere in the body,
 * then the whole paragraph. Several texts are tried in order, so a caller can pass the most
 * specific first.
 */
export const scrollToParagraph = async (
  index: number,
  text: string | string[],
  canAccess: () => boolean
) => {
  if (!Number.isInteger(index) || index < 0) return;
  const targets = (Array.isArray(text) ? text : [text]).map((item) => item.trim()).filter(Boolean);
  await Word.run(async (context) => {
    if (!canAccess()) return;
    const paragraphs = context.document.body.paragraphs;
    paragraphs.load("items");
    await context.sync();
    if (!canAccess()) return;
    const paragraph = paragraphs.items[index];
    if (!paragraph) return;
    // The body is searched only for the longer texts: a short one would match somewhere else
    // first.
    const searches = [
      ...targets.map((target) => ({ scope: paragraph, target })),
      ...targets
        .filter((target) => target.length >= 12)
        .map((target) => ({ scope: context.document.body, target })),
    ];
    for (const { scope, target } of searches) {
      try {
        if (!canAccess()) return;
        const matches = scope.search(target, { matchCase: false });
        matches.load("items");
        await context.sync();
        if (!canAccess()) return;
        if (matches.items.length > 0) {
          matches.items[0].select();
          await context.sync();
          return;
        }
      } catch {
        // A text Word can't search for (over 255 characters); try the next one.
      }
    }
    if (!canAccess()) return;
    paragraph.select();
    await context.sync();
  });
};

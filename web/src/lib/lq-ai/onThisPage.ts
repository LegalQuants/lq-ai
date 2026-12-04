/**
 * "On this page": the contents list of a Learn article (interface-redesign
 * Stage 2, P2.9; proposed ADR 0045 C19, boards #23 to #26).
 *
 * Each article lists its sections once, as `{ key, title }` pairs; the page
 * renders every section heading from that list (`sectionMap`) and the
 * contents list links to the same ids, so the two cannot drift apart.
 *
 * The list is an element of the page itself, not of the shell's right
 * sidebar: on this branch the shell has no owner-guarded way for a page to
 * publish its own sidebar content (only chat's `publishShellContext` and a
 * list page's selected item), so the contents stay in the page, beside the
 * article on wide screens and above it on narrow ones. Moving the list into
 * the sidebar later only means mounting `OnThisPage.svelte` there.
 *
 * Everything here is pure (or takes the document as an argument) so it is
 * tested without a DOM.
 */

/** One section of an article as the page declares it. */
export interface ArticleSectionSpec {
	/** Stable key; the heading's id is derived from it. */
	key: string;
	/** The heading's text, exactly as the page shows it. */
	title: string;
}

/** One entry of the contents list: the heading's id and its text. */
export interface PageSection {
	id: string;
	title: string;
}

/** The id a section's heading carries (prefixed so it cannot collide with shell ids). */
export function sectionId(key: string): string {
	return `learn-${key}`;
}

/** The contents list for an article: its sections in page order. */
export function pageSections(specs: readonly ArticleSectionSpec[]): PageSection[] {
	return specs.map((s) => ({ id: sectionId(s.key), title: s.title }));
}

/** The sections keyed by `key`, for rendering each heading from the list. */
export function sectionMap<K extends string>(
	specs: readonly { key: K; title: string }[]
): Record<K, PageSection> {
	const out = {} as Record<K, PageSection>;
	for (const s of specs) out[s.key] = { id: sectionId(s.key), title: s.title };
	return out;
}

/** The link to a section: a fragment on the current page. */
export function sectionHref(id: string): string {
	return `#${id}`;
}

/**
 * The section a page address points at (`…/learn/use#learn-kb`), or null when
 * the fragment names none of this article's sections. The shell scrolls its
 * main column, not the window, so the page itself goes there on arrival.
 */
export function sectionFromHash(hash: string, sections: readonly PageSection[]): string | null {
	let id = hash.replace(/^#/, '');
	try {
		id = decodeURIComponent(id);
	} catch {
		return null;
	}
	return sections.some((s) => s.id === id) ? id : null;
}

/**
 * Which section is current while reading: the last one whose heading has
 * reached `threshold` pixels below the top of the scrolling area. Before the
 * first heading reaches it, the first section; once the area is scrolled to
 * its end, the last section (a short final section may never reach the line).
 * `tops` are the headings' offsets from the top of the scrolling area's
 * visible part, in page order. Returns null for an article with no sections.
 *
 * `chosen` is the section the person just went to from the contents list:
 * when the area cannot scroll any further, that section stays current rather
 * than jumping to the last one (going to "The roadmap" near the end of a page
 * must not mark "GitHub").
 */
export function activeSectionId(
	tops: readonly { id: string; top: number }[],
	threshold: number,
	atEnd = false,
	chosen: string | null = null
): string | null {
	if (tops.length === 0) return null;
	if (atEnd) {
		return chosen && tops.some((t) => t.id === chosen) ? chosen : tops[tops.length - 1].id;
	}
	let current = tops[0].id;
	for (const t of tops) {
		if (t.top <= threshold) current = t.id;
		else break;
	}
	return current;
}

/** Whether a scrolling area is scrolled to its end (within a pixel of rounding). */
export function scrolledToEnd(area: {
	scrollTop: number;
	clientHeight: number;
	scrollHeight: number;
}): boolean {
	return area.scrollHeight > area.clientHeight && area.scrollTop + area.clientHeight >= area.scrollHeight - 1;
}

interface FocusableHeading {
	hasAttribute(name: string): boolean;
	setAttribute(name: string, value: string): void;
	scrollIntoView(options?: ScrollIntoViewOptions): void;
	focus(options?: FocusOptions): void;
}

/**
 * Go to a section: scroll its heading to the top and move focus to it, so a
 * keyboard or screen-reader user continues reading from there. The heading is
 * made focusable from script only (`tabindex="-1"`), so it is not added to the
 * Tab order. Returns false when the page has no element with that id.
 */
export function goToSection(
	id: string,
	doc: { getElementById(id: string): FocusableHeading | null } | undefined,
	smooth = false
): boolean {
	const heading = doc?.getElementById(id);
	if (!heading) return false;
	if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
	heading.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
	heading.focus({ preventScroll: true });
	return true;
}

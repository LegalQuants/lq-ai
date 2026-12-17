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
 * article on wide screens and collapsed above it on narrow ones. Moving the
 * list into the sidebar later only means mounting `OnThisPage.svelte` there.
 *
 * Every decision is here, pure (or taking the document and history as
 * arguments), so it is tested without a DOM.
 */

/** From this width the list sits open beside the article; below it, it is collapsed above. */
export const WIDE_QUERY = '(min-width: 1280px)';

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
 * the fragment names none of this article's sections.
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

/** How far the scrolling area can still scroll down, in px (never negative). */
export function remainingScroll(area: {
	scrollTop: number;
	clientHeight: number;
	scrollHeight: number;
}): number {
	return Math.max(0, area.scrollHeight - area.clientHeight - area.scrollTop);
}

/** Where the reader is: each heading's offset from the top of the visible area. */
export interface ReadingState {
	/** The headings' offsets from the top of the visible area, in page order. */
	tops: readonly { id: string; top: number }[];
	/** The visible area's height. */
	viewHeight: number;
	/** How far the area can still scroll down (`remainingScroll`). */
	remaining: number;
	/** A heading counts as reached within this many px of the top. */
	threshold: number;
	/** The section the reader just went to from the list or the address, if any. */
	chosen: string | null;
}

/**
 * Which section is current, and whether the reader's choice still holds.
 *
 * - A section the reader just went to stays current while its heading is in
 *   the visible area; once it leaves (scrolled past, or back below), the
 *   choice is dropped and position decides again.
 * - Otherwise the current section is the last one whose heading has reached
 *   the reading line. The line starts `threshold` px from the top; within one
 *   screen of the end it moves down in step with the scroll, reaching the
 *   bottom of the view at the end, so every heading near the end becomes
 *   current in order, and none is skipped because the page ran out.
 */
export function readingPosition(state: ReadingState): {
	active: string | null;
	chosen: string | null;
} {
	const { tops, viewHeight, remaining, threshold } = state;
	if (tops.length === 0) return { active: null, chosen: null };
	if (state.chosen) {
		const t = tops.find((x) => x.id === state.chosen);
		// 1 px of slack: a heading scrolled exactly to the top can sit at -0.5.
		if (t && t.top >= -1 && t.top < viewHeight) return { active: t.id, chosen: t.id };
	}
	let line = threshold;
	if (viewHeight > threshold && remaining < viewHeight) {
		line = threshold + (viewHeight - threshold) * (1 - remaining / viewHeight);
	}
	let active = tops[0].id;
	for (const t of tops) {
		if (t.top <= line) active = t.id;
		else break;
	}
	return { active, chosen: null };
}

/**
 * Whether a click on a contents link is ours to handle. A click with a
 * modifier key or another button (open in a new tab or window) is left to the
 * browser, as is one something else already handled.
 */
export function shouldFollowClick(event: {
	button: number;
	metaKey: boolean;
	ctrlKey: boolean;
	shiftKey: boolean;
	altKey: boolean;
	defaultPrevented: boolean;
}): boolean {
	return (
		!event.defaultPrevented &&
		event.button === 0 &&
		!event.metaKey &&
		!event.ctrlKey &&
		!event.shiftKey &&
		!event.altKey
	);
}

/**
 * The address to show after going to a section: the same address with the
 * section's fragment, so it can be copied. Null when it already shows it.
 */
export function addressWithSection(href: string, id: string): string | null {
	const url = new URL(href);
	const hash = sectionHref(id);
	if (url.hash === hash) return null;
	url.hash = hash;
	return url.href;
}

interface FocusableHeading {
	hasAttribute(name: string): boolean;
	setAttribute(name: string, value: string): void;
	scrollIntoView(options?: ScrollIntoViewOptions): void;
	focus(options?: FocusOptions): void;
}

type HeadingDoc = { getElementById(id: string): FocusableHeading | null } | undefined;

/**
 * Go to a section: scroll its heading to the top and move focus to it, so a
 * keyboard or screen-reader user continues reading from there. The heading is
 * made focusable from script only (`tabindex="-1"`), so it is not added to the
 * Tab order. Returns false when the page has no element with that id.
 */
export function goToSection(id: string, doc: HeadingDoc, smooth = false): boolean {
	const heading = doc?.getElementById(id);
	if (!heading) return false;
	if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
	heading.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
	heading.focus({ preventScroll: true });
	return true;
}

/**
 * Arriving at (or changing to) an address that names one of this article's
 * sections: go there. The shell scrolls its main column, not the window, so
 * the browser alone does not. Returns the section gone to, or null.
 */
export function goToSectionFromHash(
	hash: string,
	sections: readonly PageSection[],
	doc: HeadingDoc
): string | null {
	const id = sectionFromHash(hash, sections);
	return id && goToSection(id, doc) ? id : null;
}

/**
 * Write the section to the address after going to it from the list, keeping
 * the router's state object so Back still leaves the article in one step.
 * Returns true when the address changed.
 */
export function showSectionInAddress(
	id: string,
	loc: { href: string } | undefined,
	hist: Pick<History, 'state' | 'replaceState'> | undefined
): boolean {
	if (!loc || !hist) return false;
	const next = addressWithSection(loc.href, id);
	if (!next) return false;
	hist.replaceState(hist.state, '', next);
	return true;
}

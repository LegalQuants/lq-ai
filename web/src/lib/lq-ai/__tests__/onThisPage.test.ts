/**
 * "On this page" (interface-redesign Stage 2, P2.9): which section is
 * current while reading, and what following a contents link does. Pure
 * helpers, tested without a DOM; the page wiring is pinned by
 * `learnArticles.render.test.ts` and checked in the browser.
 */
import { describe, expect, it, vi } from 'vitest';
import {
	activeSectionId,
	goToSection,
	pageSections,
	scrolledToEnd,
	sectionFromHash,
	sectionHref,
	sectionId,
	sectionMap
} from '../onThisPage';
import {
	BUILD_SECTIONS,
	COMPARE_SECTIONS,
	HOW_SECTIONS,
	USE_SECTIONS
} from '../learnSections';

const tops = (...values: number[]) => values.map((top, i) => ({ id: `s${i}`, top }));

describe('activeSectionId', () => {
	it('is the first section before any heading reaches the line', () => {
		expect(activeSectionId(tops(200, 900, 1600), 96)).toBe('s0');
	});

	it('is the last heading at or above the line', () => {
		expect(activeSectionId(tops(-700, 40, 600), 96)).toBe('s1');
		expect(activeSectionId(tops(-700, 96, 600), 96)).toBe('s1');
		expect(activeSectionId(tops(-700, 97, 600), 96)).toBe('s0');
	});

	it('is the last section once the scrolling area is at its end', () => {
		expect(activeSectionId(tops(-900, -100, 400), 96, true)).toBe('s2');
	});

	it('keeps the section just gone to when the page cannot scroll further', () => {
		expect(activeSectionId(tops(-900, 30, 400), 96, true, 's1')).toBe('s1');
		// A stale choice from another page does not count.
		expect(activeSectionId(tops(-900, 30, 400), 96, true, 'other')).toBe('s2');
		// Away from the end, the reading line decides.
		expect(activeSectionId(tops(-900, 30, 400), 96, false, 's2')).toBe('s1');
	});

	it('is null for an article with no sections', () => {
		expect(activeSectionId([], 96)).toBeNull();
		expect(activeSectionId([], 96, true)).toBeNull();
	});
});

describe('sectionFromHash', () => {
	const list = [
		{ id: 'learn-a', title: 'A' },
		{ id: 'learn-b', title: 'B' }
	];
	it('names a section of this article only', () => {
		expect(sectionFromHash('#learn-b', list)).toBe('learn-b');
		expect(sectionFromHash('learn-a', list)).toBe('learn-a');
		expect(sectionFromHash('#lq-main', list)).toBeNull();
		expect(sectionFromHash('', list)).toBeNull();
		expect(sectionFromHash('#%E0%A4%A', list)).toBeNull();
	});
});

describe('scrolledToEnd', () => {
	it('is true only when the area scrolls and is at its end', () => {
		expect(scrolledToEnd({ scrollTop: 1000, clientHeight: 800, scrollHeight: 1800 })).toBe(true);
		expect(scrolledToEnd({ scrollTop: 999.5, clientHeight: 800, scrollHeight: 1800 })).toBe(true);
		expect(scrolledToEnd({ scrollTop: 900, clientHeight: 800, scrollHeight: 1800 })).toBe(false);
		// Nothing to scroll: the page has not been scrolled to an end.
		expect(scrolledToEnd({ scrollTop: 0, clientHeight: 800, scrollHeight: 800 })).toBe(false);
	});
});

function heading(attrs: Record<string, string> = {}) {
	return {
		attrs,
		hasAttribute: (n: string) => n in attrs,
		setAttribute: vi.fn((n: string, v: string) => {
			attrs[n] = v;
		}),
		scrollIntoView: vi.fn(),
		focus: vi.fn()
	};
}

describe('goToSection', () => {
	it('scrolls the heading to the top and moves focus to it without a second scroll', () => {
		const h = heading();
		const doc = { getElementById: (id: string) => (id === 'learn-a' ? h : null) };
		expect(goToSection('learn-a', doc)).toBe(true);
		expect(h.attrs.tabindex).toBe('-1');
		expect(h.scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' });
		expect(h.focus).toHaveBeenCalledWith({ preventScroll: true });
	});

	it('keeps a tabindex the heading already has', () => {
		const h = heading({ tabindex: '0' });
		goToSection('x', { getElementById: () => h });
		expect(h.setAttribute).not.toHaveBeenCalled();
		expect(h.attrs.tabindex).toBe('0');
	});

	it('does nothing when the page has no such heading', () => {
		expect(goToSection('missing', { getElementById: () => null })).toBe(false);
		expect(goToSection('missing', undefined)).toBe(false);
	});
});

describe('section lists', () => {
	it('derive one id and link per section, in page order', () => {
		expect(sectionId('send')).toBe('learn-send');
		expect(sectionHref('learn-send')).toBe('#learn-send');
		expect(pageSections([{ key: 'a', title: 'A' }, { key: 'b', title: 'B' }])).toEqual([
			{ id: 'learn-a', title: 'A' },
			{ id: 'learn-b', title: 'B' }
		]);
		expect(sectionMap([{ key: 'a', title: 'A' }])).toEqual({ a: { id: 'learn-a', title: 'A' } });
	});

	it.each([
		['How to use', USE_SECTIONS, 15],
		['How it works', HOW_SECTIONS, 22],
		['How to build', BUILD_SECTIONS, 7],
		['How it compares', COMPARE_SECTIONS, 2]
	])('%s lists every section once, with unique ids', (_name, specs, count) => {
		const ids = pageSections(specs).map((s) => s.id);
		expect(ids).toHaveLength(count);
		expect(new Set(ids).size).toBe(count);
	});

	it('keeps How it works section 13, which the board left out', () => {
		expect(HOW_SECTIONS.map((s) => s.key)).toContain('autonomous-primitives');
	});
});

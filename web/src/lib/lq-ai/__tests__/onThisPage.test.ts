/**
 * "On this page" (interface-redesign Stage 2, P2.9): which section is
 * current while reading, and what following a contents link or an address
 * does. Pure helpers, tested without a DOM; the page wiring is pinned by
 * `learnArticles.render.test.ts` and checked in the browser.
 */
import { describe, expect, it, vi } from 'vitest';
import {
	addressWithSection,
	goToSection,
	goToSectionFromHash,
	pageSections,
	readingPosition,
	remainingScroll,
	sectionFromHash,
	sectionHref,
	sectionId,
	sectionMap,
	shouldFollowClick,
	showSectionInAddress
} from '../onThisPage';
import {
	BUILD_SECTIONS,
	COMPARE_SECTIONS,
	HOW_SECTIONS,
	USE_SECTIONS
} from '../learnSections';

const tops = (...values: number[]) => values.map((top, i) => ({ id: `s${i}`, top }));
const VIEW = 800;
const at = (t: number[], remaining = 5000, chosen: string | null = null) =>
	readingPosition({ tops: tops(...t), viewHeight: VIEW, remaining, threshold: 96, chosen });

describe('readingPosition, away from the end', () => {
	it('is the first section before any heading reaches the line', () => {
		expect(at([200, 900, 1600]).active).toBe('s0');
	});

	it('is the last heading at or above the line', () => {
		expect(at([-700, 40, 600]).active).toBe('s1');
		expect(at([-700, 96, 600]).active).toBe('s1');
		expect(at([-700, 97, 600]).active).toBe('s0');
	});

	it('is null for an article with no sections', () => {
		expect(readingPosition({ tops: [], viewHeight: VIEW, remaining: 0, threshold: 96, chosen: 'x' })).toEqual({
			active: null,
			chosen: null
		});
	});
});

describe('readingPosition, within one screen of the end', () => {
	it('moves the line down with the scroll, so late headings become current in order', () => {
		// Sections 13, 14 and 15 near the end of How to use: 14 never reaches 96 px.
		const t = [-400, 300, 650];
		expect(at(t, 800).active).toBe('s0'); // a screen from the end: the line is still at 96
		expect(at(t, 400).active).toBe('s1'); // half way: the line is at 448
		expect(at(t, 100).active).toBe('s2'); // 100 px left: the line is at 712
	});

	it('marks the last visible heading at the very end', () => {
		expect(at([-900, 300, 700], 0).active).toBe('s2');
	});

	it('never skips a heading: as the reader scrolls on, each becomes current in turn', () => {
		const seen: string[] = [];
		// Two headings 150 px apart, both below the 96 px line when 400 px remain.
		for (let remaining = 400; remaining >= 0; remaining -= 10) {
			const scrolled = 400 - remaining;
			const a = at([-1000, 500 - scrolled, 650 - scrolled], remaining).active!;
			if (seen.at(-1) !== a) seen.push(a);
		}
		expect(seen).toEqual(['s0', 's1', 's2']);
	});
});

describe('readingPosition, a section just chosen', () => {
	it('stays current while its heading is in view, even when the line says otherwise', () => {
		// After going to s1 near the end, a 1 px scroll must not mark s0 or s2.
		expect(at([-300, 24, 500], 0, 's1')).toEqual({ active: 's1', chosen: 's1' });
		expect(at([-301, 23, 499], 1, 's1')).toEqual({ active: 's1', chosen: 's1' });
		expect(at([-900, -0.5, 600], 5000, 's1')).toEqual({ active: 's1', chosen: 's1' });
	});

	it('is dropped once the reader scrolls past it or back below the view', () => {
		expect(at([-900, -40, 30], 5000, 's1')).toEqual({ active: 's2', chosen: null });
		expect(at([200, 900, 1600], 5000, 's1')).toEqual({ active: 's0', chosen: null });
	});

	it('is dropped when it is not a section of this article', () => {
		expect(at([-900, 30, 400], 5000, 'other')).toEqual({ active: 's1', chosen: null });
	});
});

describe('remainingScroll', () => {
	it('is how far the area can still scroll, never negative', () => {
		expect(remainingScroll({ scrollTop: 900, clientHeight: 800, scrollHeight: 1800 })).toBe(100);
		expect(remainingScroll({ scrollTop: 1000, clientHeight: 800, scrollHeight: 1800 })).toBe(0);
		expect(remainingScroll({ scrollTop: 1003, clientHeight: 800, scrollHeight: 1800 })).toBe(0);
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

describe('shouldFollowClick', () => {
	const plain = {
		button: 0,
		metaKey: false,
		ctrlKey: false,
		shiftKey: false,
		altKey: false,
		defaultPrevented: false
	};
	it('handles a plain primary click', () => {
		expect(shouldFollowClick(plain)).toBe(true);
	});
	it.each([
		['Cmd', { metaKey: true }],
		['Ctrl', { ctrlKey: true }],
		['Shift', { shiftKey: true }],
		['Alt', { altKey: true }],
		['middle button', { button: 1 }],
		['already handled', { defaultPrevented: true }]
	])('leaves a %s click to the browser', (_n, change) => {
		expect(shouldFollowClick({ ...plain, ...change })).toBe(false);
	});
});

describe('the address', () => {
	it('gets the section fragment, replacing any other', () => {
		expect(addressWithSection('http://x/lq-ai/learn/use', 'learn-kb')).toBe(
			'http://x/lq-ai/learn/use#learn-kb'
		);
		expect(addressWithSection('http://x/lq-ai/learn/use?a=1#learn-send', 'learn-kb')).toBe(
			'http://x/lq-ai/learn/use?a=1#learn-kb'
		);
		expect(addressWithSection('http://x/lq-ai/learn/use#learn-kb', 'learn-kb')).toBeNull();
	});

	it('is replaced, not pushed, keeping the router state object', () => {
		const state = { 'sveltekit:history': 4 };
		const hist = { state, replaceState: vi.fn() };
		expect(showSectionInAddress('learn-kb', { href: 'http://x/lq-ai/learn/use' }, hist)).toBe(true);
		expect(hist.replaceState).toHaveBeenCalledWith(state, '', 'http://x/lq-ai/learn/use#learn-kb');
		hist.replaceState.mockClear();
		expect(showSectionInAddress('learn-kb', { href: 'http://x/lq-ai/learn/use#learn-kb' }, hist)).toBe(
			false
		);
		expect(hist.replaceState).not.toHaveBeenCalled();
		expect(showSectionInAddress('learn-kb', undefined, hist)).toBe(false);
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

describe('goToSectionFromHash (arrival, or a fragment changed later)', () => {
	const list = [{ id: 'learn-kb', title: 'KB' }];
	it('goes to a section the address names', () => {
		const h = heading();
		expect(goToSectionFromHash('#learn-kb', list, { getElementById: () => h })).toBe('learn-kb');
		expect(h.scrollIntoView).toHaveBeenCalled();
		expect(h.focus).toHaveBeenCalled();
	});
	it('ignores any other fragment, and a heading that is not there', () => {
		const h = heading();
		expect(goToSectionFromHash('#other', list, { getElementById: () => h })).toBeNull();
		expect(h.scrollIntoView).not.toHaveBeenCalled();
		expect(goToSectionFromHash('#learn-kb', list, { getElementById: () => null })).toBeNull();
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

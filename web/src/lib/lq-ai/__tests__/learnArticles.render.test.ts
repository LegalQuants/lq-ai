/**
 * Learn (interface-redesign Stage 2, P2.9; boards #22 to #26), rendered in
 * node (`svelte/server`): each article's "On this page" list names exactly
 * the article's section headings, in order, and links to their ids; the
 * page header keeps the one `h1` (no page draws its own), and no page adds a
 * second `main` inside the shell's. Scrolling and focus are checked in the
 * browser; the logic behind them is in `onThisPage.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import LearnPage from '../../../routes/lq-ai/learn/+page.svelte';
import UsePage from '../../../routes/lq-ai/learn/use/+page.svelte';
import HowPage from '../../../routes/lq-ai/learn/how/+page.svelte';
import BuildPage from '../../../routes/lq-ai/learn/build/+page.svelte';
import ComparePage from '../../../routes/lq-ai/learn/compare/+page.svelte';
import { BUILD_SECTIONS, COMPARE_SECTIONS, HOW_SECTIONS, USE_SECTIONS } from '../learnSections';
import { pageSections } from '../onThisPage';

function text(html: string): string {
	return html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, '')
		.replace(/&amp;/g, '&')
		.replace(/&#39;|&apos;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/\s+/g, ' ')
		.trim();
}

/** Every h2 on the page, with its id (if any) and its text. */
function headings(html: string): { id: string | null; title: string }[] {
	return [...html.matchAll(/<h2([^>]*)>([\s\S]*?)<\/h2>/g)].map((m) => ({
		id: /\sid="([^"]+)"/.exec(m[1])?.[1] ?? null,
		title: text(m[2])
	}));
}

/** The "On this page" list: each link's fragment, text and current marker. */
function contents(html: string) {
	const nav = /<nav[^>]*data-testid="lq-on-this-page"[^>]*>([\s\S]*?)<\/nav>/.exec(html);
	if (!nav) return null;
	return {
		label: text(/<p[^>]*>([\s\S]*?)<\/p>/.exec(nav[1])?.[1] ?? ''),
		labelled: /aria-labelledby="([^"]+)"/.exec(nav[0])?.[1],
		links: [...nav[1].matchAll(/<a([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({
			href: /href="([^"]+)"/.exec(m[1])?.[1],
			title: text(m[2]),
			current: /aria-current="location"/.test(m[1])
		}))
	};
}

const articles = [
	['How to use', UsePage, USE_SECTIONS],
	['How it works', HowPage, HOW_SECTIONS],
	['How to build', BuildPage, BUILD_SECTIONS],
	['How it compares', ComparePage, COMPARE_SECTIONS]
] as const;

describe.each(articles)('Learn: %s', (_name, Page, specs) => {
	const { body } = render(Page);
	const expected = pageSections(specs);

	it('renders every listed section as an h2 with its id, and no other h2', () => {
		expect(headings(body)).toEqual(expected);
	});

	it('lists every h2 under "On this page", in order, linking to its id', () => {
		const list = contents(body);
		expect(list).not.toBeNull();
		expect(list!.label).toBe('On this page');
		expect(body).toContain(`id="${list!.labelled}"`);
		expect(list!.links.map((l) => ({ id: l.href?.replace(/^#/, ''), title: l.title }))).toEqual(
			headings(body)
		);
		expect(list!.links.every((l) => l.href?.startsWith('#'))).toBe(true);
	});

	it('marks the first section as current before any scrolling', () => {
		expect(contents(body)!.links.map((l) => l.current)).toEqual(
			expected.map((_, i) => i === 0)
		);
	});

	it('leaves the h1 to the page header and adds no second main', () => {
		expect(body).not.toMatch(/<h1[\s>]/);
		expect(body).not.toMatch(/<main[\s>]/);
	});

	it('has no in-page back link (the header breadcrumb leads back to Learn)', () => {
		expect(body).not.toContain('lq-back-link');
	});
});

describe('Learn landing page', () => {
	const { body } = render(LearnPage);

	it('has four cards with sentence-case titles and their destinations', () => {
		const cards = [...body.matchAll(/<a class="lq-learn-card[^"]*" href="([^"]+)"[\s\S]*?<h2[^>]*>([\s\S]*?)<\/h2>/g)].map(
			(m) => [m[1], text(m[2])]
		);
		expect(cards).toEqual([
			['/lq-ai/learn/use', 'How to use'],
			['/lq-ai/learn/how', 'How it works'],
			['/lq-ai/learn/build', 'How to build'],
			['/lq-ai/learn/compare', 'How it compares']
		]);
	});

	it('has no contents list, no h1 and no second main', () => {
		expect(contents(body)).toBeNull();
		expect(body).not.toMatch(/<h1[\s>]/);
		expect(body).not.toMatch(/<main[\s>]/);
	});
});

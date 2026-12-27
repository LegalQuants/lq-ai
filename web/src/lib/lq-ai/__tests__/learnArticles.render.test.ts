/**
 * Learn (interface-redesign Stage 2, P2.9; boards #22 to #26), rendered in
 * node (`svelte/server`): each article's "On this page" list names exactly
 * the article's section headings, in order, and links to their ids; the
 * page header keeps the one `h1` (no page draws its own), and no page adds a
 * second `main` inside the shell's. Scrolling and focus are checked in the
 * browser; the logic behind them is in `onThisPage.test.ts`.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import LearnPage from '../../../routes/lq-ai/learn/+page.svelte';
import UsePage from '../../../routes/lq-ai/learn/use/+page.svelte';
import HowPage from '../../../routes/lq-ai/learn/how/+page.svelte';
import BuildPage from '../../../routes/lq-ai/learn/build/+page.svelte';
import ComparePage from '../../../routes/lq-ai/learn/compare/+page.svelte';
import { BUILD_SECTIONS, COMPARE_SECTIONS, HOW_SECTIONS, USE_SECTIONS } from '../learnSections';
import { pageSections } from '../onThisPage';
import learnLinks from './fixtures/learnLinks.json';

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
	const labelled = /aria-labelledby="([^"]+)"/.exec(nav[0])?.[1];
	const labelEl = new RegExp(`<(\\w+)[^>]*\\sid="${labelled}"[^>]*>([\\s\\S]*?)</\\1>`).exec(nav[1]);
	return {
		label: text(labelEl?.[2] ?? ''),
		labelled,
		// Narrow-first: the server renders the collapsed form (a closed <details>).
		collapsed: /<details[^>]*class="lq-on-this-page-details[^"]*"(?![^>]*\sopen)[^>]*>/.test(nav[1]) &&
			/<summary[^>]*>/.test(nav[1]),
		links: [...nav[1].matchAll(/<a([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({
			href: /href="([^"]+)"/.exec(m[1])?.[1],
			title: text(m[2]),
			current: /aria-current="location"/.test(m[1])
		}))
	};
}

/**
 * Every link on a page except its own contents fragments, in page order. The
 * fixture was taken from these pages and checked against the base branch:
 * each base destination is present (the in-page "Learn" back links aside,
 * which the header breadcrumb replaces).
 */
function pageLinks(html: string): string[] {
	return [...html.matchAll(/<a\s[^>]*?href="([^"]+)"/g)]
		.map((m) => m[1].replace(/&amp;/g, '&'))
		.filter((h) => !h.startsWith('#learn-'));
}
const LINKS = learnLinks as Record<string, string[]>;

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

	it('renders the list collapsed in a closed disclosure named "On this page" by default', () => {
		expect(contents(body)!.collapsed).toBe(true);
		expect(body.match(/<nav[\s>]/g)).toHaveLength(1);
	});

	it('keeps every link destination on the page', () => {
		expect(pageLinks(body)).toEqual(LINKS[_name]);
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

describe('Learn: How to use', () => {
	const { body } = render(UsePage);
	const section = (id: string): string => {
		const m = new RegExp(`data-testid="lq-ai-learn-use-section-${id}"[\\s\\S]*?</section>`).exec(body);
		expect(m, `section ${id}`).not.toBeNull();
		return text(`<section ${m![0]}`);
	};

	it.each(['skill-invoke', 'capture'])('explains the slash picker limit in %s', (id) => {
		expect(section(id)).toMatch(/picker is unavailable[^.]*New harness/i);
	});

	it('warns about missing uploads in a completed export before account deletion', () => {
		const guidance = section('gdpr');
		expect(guidance).toMatch(/completed export[^.]*missing/i);
		expect(guidance).toMatch(/Before [^.]*deletion[^.]*files\/[^.]*__MISSING\.txt/);
	});

	it('says where an export names the files it could not copy', () => {
		expect(section('gdpr')).toMatch(/Account settings names[^.]*README\.md/);
	});

	it('explains older ZIPs and what happens when an export expires', () => {
		const guidance = section('gdpr');
		expect(guidance).toMatch(/Older exports[^.]*list/i);
		expect(guidance).toMatch(/expires after seven days/i);
		expect(guidance).toMatch(
			/reopen Account settings[^.]*no longer see[^.]*names[^.]*download link/i
		);
	});

	it('names the four wizard sections', () => {
		for (const title of [
			'What does this skill do?',
			'When should it run?',
			'What does it produce?',
			'Try it out'
		]) {
			expect(section('wizard')).toContain(title);
		}
	});

	it('promises no field the wizard does not have', () => {
		const claims = [section('capture'), section('fork'), section('wizard')].join(' ');
		for (const stale of [
			/input variables/i,
			/reference files/i,
			/worked example/i,
			/input schema/i,
			/system prompt/i
		]) {
			expect(claims).not.toMatch(stale);
		}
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

	it('keeps every link destination on the page', () => {
		expect(pageLinks(body)).toEqual(LINKS['Learn']);
	});

	it('has no contents list, no h1 and no second main', () => {
		expect(contents(body)).toBeNull();
		expect(body).not.toMatch(/<h1[\s>]/);
		expect(body).not.toMatch(/<main[\s>]/);
	});
});

const REPO_ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));

/**
 * Every literal `action="..."` in the API code. Docstrings are dropped first, so
 * an example in one does not count as a write. A name built from a prefix, such
 * as `auditor.{event}`, is not collected: a page that names one needs a check of
 * both halves here.
 */
function writtenActions(dir: string): Set<string> {
	const found = new Set<string>();
	for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
		if (!file.endsWith('.py')) continue;
		const source = readFileSync(join(dir, file), 'utf8').replace(
			/"""[\s\S]*?"""/g,
			''
		);
		for (const m of source.matchAll(/^\s*action="([a-z0-9_]+\.[a-z0-9_.]+)"/gm)) found.add(m[1]);
	}
	return found;
}

/** The names a page gives under its "Audit action" labels. */
function namedActions(html: string): string[] {
	return [...html.matchAll(/Audit action:<\/strong>([\s\S]*?)<\/p>/g)].flatMap((m) =>
		[...m[1].matchAll(/<code[^>]*>([\s\S]*?)<\/code>/g)].map((c) => text(c[1]))
	);
}

/** Names that do not equal a whole written action. */
function unwritten(names: string[], actions: Set<string>): string[] {
	return names.filter((name) => !actions.has(name));
}

/** Links into this repository whose file or folder does not exist. */
function deadRepoLinks(links: string[]): string[] {
	return links.filter((href) => {
		const path = /^https:\/\/github\.com\/LegalQuants\/lq-ai\/(?:blob|tree)\/main\/([^#?]*)/.exec(
			href
		)?.[1];
		return path !== undefined && !existsSync(join(REPO_ROOT, decodeURIComponent(path)));
	});
}

describe('Learn: what the pages give as proof exists', () => {
	const actions = writtenActions(join(REPO_ROOT, 'api/app'));
	const pages = [['Learn', LearnPage] as const, ...articles.map(([name, Page]) => [name, Page] as const)];

	it.each(pages)('%s names only audit actions the API writes', (_name, Page) => {
		const { body } = render(Page);
		const names = namedActions(body);
		expect(names.length > 0).toBe(body.includes('Audit action'));
		expect(unwritten(names, actions)).toEqual([]);
	});

	it.each(pages)('%s links only to repository paths that exist', (_name, Page) => {
		expect(deadRepoLinks(pageLinks(render(Page).body))).toEqual([]);
	});

	it('reads names and links from How to use', () => {
		const { body } = render(UsePage);
		expect(namedActions(body).length).toBeGreaterThan(0);
		expect(pageLinks(body).some((h) => h.includes('/blob/main/'))).toBe(true);
	});

	it('rejects a name found only inside a longer one, and a missing file', () => {
		expect(actions.has('user_skill.created')).toBe(true);
		expect(unwritten(['skill.created', 'user_skill.create'], actions)).toEqual([
			'skill.created',
			'user_skill.create'
		]);
		const missing = 'https://github.com/LegalQuants/lq-ai/blob/main/web/cypress/e2e/no-such.cy.ts';
		expect(deadRepoLinks([missing])).toEqual([missing]);
	});
});

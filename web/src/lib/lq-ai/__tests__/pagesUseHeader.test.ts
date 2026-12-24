/**
 * Every LQ.AI page puts its title in the shell's page header
 * (interface-redesign Stage 2, S2-2): it publishes a title with
 * `usePageShell`, and nothing else in LQ.AI draws an `h1`, so the header's
 * title is the page's one `h1`.
 *
 * Read from source, like the other shell checklists: a page that draws its
 * own `h1` again, a component that adds one, or a page that stops publishing
 * a title, fails here.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix, relative, resolve, sep, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const routes = resolve(here, '../../../routes/lq-ai');
const lib = resolve(here, '..');
const src = resolve(here, '../../..');

// Exemptions and publisher maps use slash-delimited keys on every platform.
function pathKey(root: string, file: string, paths = { relative, sep }) {
	return paths.relative(root, file).split(paths.sep).join('/');
}

function walk(dir: string, keep: (name: string) => boolean): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return name === '__tests__' ? [] : walk(path, keep);
		return keep(name) ? [path] : [];
	});
}

/**
 * Whether a Svelte source draws an `h1`: a literal `<h1`, or an `LqTitle`
 * whose `order` is 1, wherever the attribute sits in the tag, or which has no
 * `order` at all (its default is 1).
 */
export function drawsH1(source: string): boolean {
	if (/<h1\b/.test(source)) return true;
	for (const m of source.matchAll(/<LqTitle\b([^>]*)>/g)) {
		const order = m[1].match(/\border\s*=\s*(?:\{\s*(\d)\s*\}|"(\d)"|'(\d)')/);
		if (!order) return true;
		if ((order[1] ?? order[2] ?? order[3]) === '1') return true;
	}
	return false;
}

/** Whether a source publishes a header title: `usePageShell({ title… })` or `.header(`. */
function publishesTitle(source: string): boolean {
	return /usePageShell\(\s*\{[^)]*\btitle\s*:/.test(source) || /\.header\(\s*\{[^)]*\btitle\s*:/.test(source);
}

/** Pages outside the shell's header, each with its reason. */
const EXEMPT: Record<string, string> = {
	'login/+page.svelte': 'no shell',
	'change-password/+page.svelte': 'no shell',
	'word-addin/oauth-start/+page.svelte': 'no shell',
	'+page.svelte': 'Home: its board has no header; the welcome greeting is its h1'
};

/** Pages whose title is published by a component they render. */
const VIA_COMPONENT: Record<string, string> = {
	// With a chat open, ChatPanel publishes "matter / title" (P2.1b); with none, All chats (P2.3).
	'chats/+page.svelte': 'components/AllChats.svelte',
	'autonomous/orchestration/chat/+page.svelte': 'components/OrchestrationChat.svelte',
	'autonomous/orchestration/chat/[id]/+page.svelte': 'components/OrchestrationChat.svelte'
};

/**
 * Pages whose header comes from their layout. They must not publish a title
 * of their own, which would cover the layout's (the header shows the newest).
 */
const VIA_LAYOUT: Record<string, string> = {
	'settings/account/+page.svelte': 'settings/+layout.svelte',
	'settings/appearance/+page.svelte': 'settings/+layout.svelte',
	'settings/autonomous/+page.svelte': 'settings/+layout.svelte',
	// The Customise list pages show "Customise" over the tab row (P2.4a; #09, #13, #15, #21).
	'(customise)/skills/+page.svelte': '(customise)/+layout.svelte',
	'(customise)/knowledge/+page.svelte': '(customise)/+layout.svelte',
	'(customise)/playbooks/+page.svelte': '(customise)/+layout.svelte',
	'(customise)/saved-prompts/+page.svelte': '(customise)/+layout.svelte'
};

/** The only LQ.AI sources that may draw an h1 (paths from `web/src`). */
const MAY_DRAW_H1 = new Set([
	'lib/lq-ai/components/PageHeader.svelte',
	'lib/lq-ai/components/GuidedDashboardWelcome.svelte',
	'lib/lq-ai/components/ChangePasswordCard.svelte',
	'routes/lq-ai/login/+page.svelte',
	'routes/lq-ai/word-addin/oauth-start/+page.svelte'
]);

describe('source path keys', () => {
	it.each([win32, posix])('matches nested routes and component exceptions with $sep', (paths) => {
		const route = pathKey('routes', paths.join('routes', 'settings', 'account', '+page.svelte'), paths);
		expect(VIA_LAYOUT[route]).toBe('settings/+layout.svelte');
		const file = paths.join('src', 'lib', 'lq-ai', 'components', 'PageHeader.svelte');
		expect(MAY_DRAW_H1.has(pathKey('src', file, paths))).toBe(true);
	});
});

describe('the h1 detector', () => {
	it('catches every way of drawing an h1', () => {
		expect(drawsH1('<h1>T</h1>')).toBe(true);
		expect(drawsH1('<LqTitle order={1} size="20">T</LqTitle>')).toBe(true);
		expect(drawsH1('<LqTitle size="20" order={1}>T</LqTitle>')).toBe(true);
		expect(drawsH1('<LqTitle\n\tsize="20"\n\torder={1}\n>T</LqTitle>')).toBe(true);
		expect(drawsH1('<LqTitle size="20">T</LqTitle>')).toBe(true);
		expect(drawsH1('<LqTitle order={2} size="20">T</LqTitle>')).toBe(false);
		expect(drawsH1('<h2>T</h2>')).toBe(false);
	});
});

describe('every LQ.AI page uses the page header', () => {
	const all = walk(routes, (n) => n === '+page.svelte').map((p) => pathKey(routes, p));

	it('finds the route tree', () => {
		expect(all.length).toBeGreaterThan(40);
	});

	for (const page of all.filter((p) => !(p in EXEMPT))) {
		it(page, () => {
			const source = readFileSync(join(routes, page), 'utf8');
			expect(drawsH1(source), 'draws its own h1').toBe(false);
			const publisher = VIA_COMPONENT[page]
				? readFileSync(join(lib, VIA_COMPONENT[page]), 'utf8')
				: VIA_LAYOUT[page]
					? readFileSync(join(routes, VIA_LAYOUT[page]), 'utf8')
					: source;
			expect(publishesTitle(publisher), 'publishes a title').toBe(true);
			expect(drawsH1(publisher), 'its publisher draws its own h1').toBe(false);
			if (VIA_LAYOUT[page])
				expect(publishesTitle(source), 'covers its layout\u2019s title with its own').toBe(false);
		});
	}
});

describe('the Customise pages (P2.4a)', () => {
	const customise = walk(join(routes, '(customise)'), (n) => n === '+page.svelte').map((p) =>
		relative(routes, p)
	);

	it('finds the four areas and their sub-pages', () => {
		expect(customise.length).toBeGreaterThanOrEqual(10);
	});

	it('the layout publishes "Customise" and renders the Customise page', () => {
		const layout = readFileSync(join(routes, '(customise)/+layout.svelte'), 'utf8');
		expect(layout).toMatch(/usePageShell\(\{\s*title:\s*'Customise'\s*\}\)/);
		// The current address, so the list pages get their tab row and column.
		expect(layout).toMatch(
			/<CustomisePage\s+pathname=\{\$page\.url\.pathname\}\s*>\s*<slot \/>\s*<\/CustomisePage>/
		);
	});

	// A page inside an area carries "Customise / <area>" before its title (#10, #11, #14, #16).
	for (const page of customise.filter((p) => !(p in VIA_LAYOUT))) {
		it(`${page} carries the Customise breadcrumb of its area`, () => {
			const source = readFileSync(join(routes, page), 'utf8');
			const area = page.split('/')[1];
			expect(source).toContain(`breadcrumb: customiseBreadcrumb('${area}')`);
		});
	}

	// A playbook's result sits outside the group (its address did not move) but
	// belongs to the Playbooks area (`alsoUnder` in nav.ts): same breadcrumb (P2.6).
	it('playbook-executions/[id]/+page.svelte carries the Playbooks breadcrumb', () => {
		const source = readFileSync(join(routes, 'playbook-executions/[id]/+page.svelte'), 'utf8');
		expect(source).toContain(`breadcrumb: customiseBreadcrumb('playbooks')`);
	});
});

describe('nothing else in LQ.AI draws an h1', () => {
	const files = [...walk(routes, (n) => n.endsWith('.svelte')), ...walk(lib, (n) => n.endsWith('.svelte'))]
		.map((p) => pathKey(src, p))
		// LqTitle is the primitive itself: it renders the heading level it is given.
		.filter((p) => p !== 'lib/lq-ai/components/shared/LqTitle.svelte');

	it('scans the whole tree', () => {
		expect(files.length).toBeGreaterThan(150);
	});

	it('only the header and the pages without a shell draw one', () => {
		const offenders = files.filter(
			(p) => !MAY_DRAW_H1.has(p) && drawsH1(readFileSync(join(src, p), 'utf8'))
		);
		expect(offenders).toEqual([]);
	});
});

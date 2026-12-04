/**
 * Every LQ.AI page puts its title in the shell's page header
 * (interface-redesign Stage 2, S2-2): it publishes with `usePageShell` and
 * draws no in-page `h1`, so the header's title is the page's one `h1`.
 *
 * Read from source, like the other shell checklists: a page that draws its
 * own `h1` again, or stops publishing, fails here.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const routes = resolve(here, '../../../routes/lq-ai');
const lib = resolve(here, '..');

function pages(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return pages(path);
		return name === '+page.svelte' ? [relative(routes, path)] : [];
	});
}

/** Pages outside the shell's header, each with its reason. */
const EXEMPT: Record<string, string> = {
	'login/+page.svelte': 'no shell',
	'change-password/+page.svelte': 'no shell',
	'word-addin/oauth-start/+page.svelte': 'no shell',
	'+page.svelte': 'Home: its board has no header; the welcome greeting is its h1',
	'chats/+page.svelte': 'ChatPanel publishes the open chat’s title',
	'matters/[id]/+page.svelte': 'ChatPanel publishes the open chat’s title (P2.1b)'
};

/** Pages whose title is published by a component they render. */
const VIA_COMPONENT: Record<string, string> = {
	'autonomous/orchestration/chat/+page.svelte': 'components/OrchestrationChat.svelte',
	'autonomous/orchestration/chat/[id]/+page.svelte': 'components/OrchestrationChat.svelte'
};

/** Pages whose header comes from their layout. */
const VIA_LAYOUT: Record<string, string> = {
	'settings/account/+page.svelte': 'settings/+layout.svelte',
	'settings/appearance/+page.svelte': 'settings/+layout.svelte',
	'settings/autonomous/+page.svelte': 'settings/+layout.svelte'
};

const H1 = /<h1\b|<LqTitle\s+order=\{1\}/;

describe('every LQ.AI page uses the page header', () => {
	const all = pages(routes);

	it('finds the route tree', () => {
		expect(all.length).toBeGreaterThan(40);
	});

	for (const page of all.filter((p) => !(p in EXEMPT))) {
		it(page, () => {
			const source = readFileSync(join(routes, page), 'utf8');
			expect(source, 'draws its own h1').not.toMatch(H1);
			const publisher = VIA_COMPONENT[page]
				? readFileSync(join(lib, VIA_COMPONENT[page]), 'utf8')
				: VIA_LAYOUT[page]
					? readFileSync(join(routes, VIA_LAYOUT[page]), 'utf8')
					: source;
			expect(publisher, 'publishes its title').toMatch(/usePageShell\(/);
			expect(publisher, 'its publisher draws its own h1').not.toMatch(H1);
		});
	}
});

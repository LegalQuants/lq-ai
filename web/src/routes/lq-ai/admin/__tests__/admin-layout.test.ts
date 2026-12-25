/**
 * The Admin layout's tab row (source-level: the layout reads `$app/stores`,
 * which has no server-render harness here). For the people who may see the
 * Admin row the left sidebar carries Admin's own navigation, so the tab row
 * is left out for them; anyone else keeps it exactly as before.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { ADMIN_AREAS } from '$lib/lq-ai/nav';

const source = readFileSync(resolve(__dirname, '../+layout.svelte'), 'utf8');

describe('Admin layout tab row', () => {
	it('links to the same areas as the Admin navigation, in the same order', () => {
		const hrefs = [...source.matchAll(/href: '([^']+)'/g)].map((m) => m[1]);
		expect(hrefs).toEqual(ADMIN_AREAS.map((a) => a.route));
	});

	it('keeps the tab row labels as they were for the people who still see it', () => {
		const labels = [...source.matchAll(/label: '([^']+)'/g)].map((m) => m[1]);
		expect(labels).toEqual([
			'Matter access',
			'Audit log',
			'Models',
			'Provider keys',
			'Research sources',
			'Word add-in',
			'Intake bridges',
			'Community skills',
			'Developer Support'
		]);
	});

	it('shows the tab row exactly when the sidebar does not carry Admin navigation', () => {
		expect(source).toMatch(
			/\$: tabRow = !showsAdminNavigation\(pathname, \$auth\.user \?\? null\);/
		);
		const open = source.indexOf('{#if tabRow}');
		const nav = source.indexOf('<nav class="admin-nav"');
		const close = source.indexOf('{/if}');
		expect(open).toBeGreaterThan(-1);
		expect(open).toBeLessThan(nav);
		expect(close).toBeGreaterThan(source.indexOf('</nav>'));
		// The page itself renders either way: the layout adds no gate of its own.
		expect(source.indexOf('<slot />')).toBeGreaterThan(close);
	});
});

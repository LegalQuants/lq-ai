/**
 * The Customise page's column and tab row (interface-redesign P2.4a; C8,
 * C21; boards #09, #13, #15, #21), rendered on the server: on the four list
 * pages the column holds a labelled navigation of four links in the boards'
 * order with the page's own tab current; on their sub-pages and outside
 * Customise there is neither.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import CustomisePage from '../components/CustomisePage.svelte';
import { CUSTOMISE_TABS } from '../nav';

const html = (pathname: string) => render(CustomisePage, { props: { pathname } }).body;

/** Each tab link as [href, label, current?]. */
function tabs(body: string): [string, string, boolean][] {
	return [...body.matchAll(/<a\b([^>]*)>([^<]*)<\/a>/g)].map((m) => [
		m[1].match(/href="([^"]+)"/)![1],
		m[2].trim(),
		/aria-current="page"/.test(m[1])
	]);
}

describe('CustomisePage', () => {
	it.each(CUSTOMISE_TABS.map((t) => [t.route, t.id] as const))(
		'on %s: one labelled navigation, four tabs, %s current',
		(pathname, id) => {
			const body = html(pathname);
			expect(body.match(/<nav\b/g)).toHaveLength(1);
			expect(body).toMatch(/<nav[^>]*aria-label="Customise sections"/);
			// Links in a navigation landmark, not an ARIA tab list.
			expect(body).not.toContain('role="tab');
			const shown = tabs(body);
			expect(shown.map(([href, label]) => [href, label])).toEqual([
				['/lq-ai/skills', 'Skills'],
				['/lq-ai/knowledge', 'Knowledge'],
				['/lq-ai/playbooks', 'Playbooks'],
				['/lq-ai/saved-prompts', 'Saved prompts']
			]);
			expect(shown.filter(([, , current]) => current).map(([href]) => href)).toEqual([pathname]);
			const current = body.match(new RegExp(`<a\\b[^>]*data-customise-tab="${id}"[^>]*>`))![0];
			expect(current).toContain('lq-customise-tab-current');
			expect(body.match(/lq-customise-tab-current/g)).toHaveLength(1);
		}
	);

	// The title is what is announced on arriving; a page without one leaves the
	// previous page's title in place.
	it.each(CUSTOMISE_TABS.map((t) => [t.route, t.label] as const))(
		'the page at %s is titled after its tab, %s',
		(route, label) => {
			const page = new URL(
				'../../../routes/lq-ai/(customise)/' + route.split('/').pop() + '/+page.svelte',
				import.meta.url
			);
			expect(readFileSync(fileURLToPath(page), 'utf8')).toContain(
				'<title>' + label + ' · LQ.AI</title>'
			);
		}
	);

	it('sits in the full column on Skills and a centred one elsewhere (#09; #13, #15, #21)', () => {
		const column = (pathname: string) => html(pathname).match(/<div\b[^>]*lq-customise-column[^>]*>/)![0];
		expect(column('/lq-ai/skills')).not.toContain('lq-customise-column-centred');
		for (const pathname of ['/lq-ai/knowledge', '/lq-ai/playbooks', '/lq-ai/saved-prompts'])
			expect(column(pathname)).toContain('lq-customise-column-centred');
	});

	it.each([
		'/lq-ai/skills/new',
		'/lq-ai/skills/s1',
		'/lq-ai/skills/s1/edit',
		'/lq-ai/skills/workspaces',
		'/lq-ai/knowledge/kb1',
		'/lq-ai/playbooks/easy',
		'/lq-ai/playbook-executions/e1',
		'/lq-ai'
	])('is absent on %s (sub-pages carry a breadcrumb instead)', (pathname) => {
		const body = html(pathname);
		expect(body).not.toContain('<nav');
		expect(body).not.toContain('lq-customise-tab');
		expect(body).not.toContain('lq-customise-column');
	});

	it('renders the page once, outside any branch, so a list-to-sub-page move keeps the page subtree', () => {
		const source = readFileSync(
			fileURLToPath(new URL('../components/CustomisePage.svelte', import.meta.url)),
			'utf8'
		);
		const markup = source.slice(source.indexOf('</script>'), source.indexOf('<style'));
		expect(markup.match(/<slot\b/g)).toHaveLength(1);
		// Every {#if} closes before the slot: only the tab row is conditional.
		const slot = markup.indexOf('<slot');
		expect(markup.lastIndexOf('{#if')).toBeLessThan(slot);
		expect(markup.lastIndexOf('{/if}')).toBeLessThan(slot);
		expect(markup.lastIndexOf('{:else')).toBe(-1);
	});
});

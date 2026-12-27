/**
 * W160: the Autonomous tab row on a phone. Layout cannot run here (no DOM),
 * so the rules that keep all nine tabs readable and on screen are pinned in
 * the layout's own CSS; the visual check is a browser retest at 390 px.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
	resolve(dirname(fileURLToPath(import.meta.url)), '../+layout.svelte'),
	'utf8'
);
const rule = (selector: string): string => {
	const escaped = selector.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&');
	return new RegExp(`\\n\\t${escaped} \\{([^}]*)\\}`).exec(source)?.[1] ?? '';
};

describe('the Autonomous tab row', () => {
	it('wraps onto more lines instead of squeezing the tabs', () => {
		expect(rule('.admin-nav-list')).toMatch(/flex-wrap: wrap;/);
		expect(rule('.admin-nav-list > li')).toMatch(/flex: none;/);
	});

	it('keeps each label on one line', () => {
		expect(rule('.admin-nav-link')).toMatch(/white-space: nowrap;/);
	});

	it('still lists all nine tabs, Notifications last', () => {
		const labels = [...source.matchAll(/label: '([^']+)'/g)].map((m) => m[1]);
		expect(labels).toEqual([
			'Configure',
			'Sessions',
			'Matter intake',
			'Memory',
			'Precedents',
			'Proposals',
			'Schedules',
			'Watches',
			'Notifications'
		]);
	});
});

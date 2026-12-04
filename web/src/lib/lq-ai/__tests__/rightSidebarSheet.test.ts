/**
 * The right sidebar as a sheet on a narrow screen is a modal dialog: the rest
 * of the shell goes inert while it shows. These are the pure helpers that
 * pick and restore the inert elements (no DOM environment exists in web/).
 */
import { describe, expect, it } from 'vitest';

import { applySheetInert, sheetInertTargets } from '../rightSidebar';

function el(name: string, role: string | null = null, inert = false) {
	return { name, inert, getAttribute: (attr: string) => (attr === 'role' ? role : null) };
}

describe('the sheet makes the rest of the shell inert', () => {
	it('picks every sibling except the sheet and anything that must stay reachable', () => {
		const sheet = el('sheet', 'dialog');
		const siblings = [
			el('left sidebar'),
			el('page header'),
			el('main'),
			sheet,
			el('attribution'),
			el('timeout warning', 'alert'),
			el('another dialog', 'alertdialog')
		];
		expect(sheetInertTargets(siblings, sheet).map((s) => s.name)).toEqual([
			'left sidebar',
			'page header',
			'main',
			'attribution'
		]);
	});

	it('restores only what it changed', () => {
		const main = el('main');
		const already = el('already inert', null, true);
		const undo = applySheetInert([main, already]);
		expect(main.inert).toBe(true);
		expect(already.inert).toBe(true);
		undo();
		expect(main.inert).toBe(false);
		expect(already.inert).toBe(true);
	});
});

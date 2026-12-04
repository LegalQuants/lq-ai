/**
 * The right sidebar as a sheet on a narrow screen is a modal dialog: the rest
 * of the shell goes inert while it shows. These are the pure helpers that
 * pick and restore the inert elements (no DOM environment exists in web/).
 */
import { describe, expect, it } from 'vitest';

import { applySheetInert, sheetInertTargets, sheetTabTarget } from '../rightSidebar';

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

describe('Tab and Shift+Tab stay inside the sheet while it is modal', () => {
	const close = 'close';
	const field = 'field';
	const save = 'save';
	const stay = 'stay signed in';
	const list = [close, field, save, stay];

	it('wraps Shift+Tab on the first control to the last', () => {
		expect(sheetTabTarget(list, close, true)).toBe(stay);
	});

	it('wraps Tab on the last control to the first', () => {
		expect(sheetTabTarget(list, stay, false)).toBe(close);
	});

	it('leaves Tab and Shift+Tab between controls to the browser', () => {
		expect(sheetTabTarget(list, close, false)).toBeNull();
		expect(sheetTabTarget(list, field, true)).toBeNull();
		expect(sheetTabTarget(list, save, false)).toBeNull();
	});

	it('brings focus that is not on a listed control back in: first, or last on Shift+Tab', () => {
		expect(sheetTabTarget(list, null, false)).toBe(close);
		expect(sheetTabTarget(list, null, true)).toBe(stay);
		expect(sheetTabTarget(list, 'skip to main content', false)).toBe(close);
		expect(sheetTabTarget(list, 'skip to main content', true)).toBe(stay);
	});

	it('keeps focus on the close button when it is the only control', () => {
		expect(sheetTabTarget([close], close, true)).toBe(close);
		expect(sheetTabTarget([close], close, false)).toBe(close);
	});

	it('has nothing to move to with no controls', () => {
		expect(sheetTabTarget([], null, false)).toBeNull();
	});
});

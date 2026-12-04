/**
 * The list-pattern primitives (interface redesign S2-3; gap list A: "list
 * pattern", "⋯ menu", "+N"; C24, C29, C41, C42, C48, C52).
 *
 * Like the other web tests this runs without a DOM: the components render on
 * the server, and what they decide is pure logic in `listPattern.ts`. Key
 * presses reach that logic through bits-ui (Enter or Space on an entry is a
 * `select`, on the confirming entry a `confirm`; Escape, Tab away or a click
 * outside is a `close`), so the keyboard paths are tested as those events.
 * Moving between entries with the arrow keys and focus returning to the
 * button are bits-ui's own and are not exercised here.
 */
import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';

import LqRowMenu from '../components/shared/LqRowMenu.svelte';
import LqFilterSelect from '../components/shared/LqFilterSelect.svelte';
import LqFilterRow from '../components/shared/LqFilterRow.svelte';
import LqPillCell from '../components/shared/LqPillCell.svelte';
import LqListCount from '../components/shared/LqListCount.svelte';
import ListPatternTable from './fixtures/ListPatternTable.svelte';
import {
	LQ_ROW_MENU_CONFIRM_DELAY,
	LQ_ROW_MENU_IDLE,
	countLabel,
	filterSelected,
	filterTriggerLabel,
	fitPillCount,
	pillOverflowLabel,
	rowMenuConfirmTitle,
	rowMenuStep,
	rowMenuTriggerLabel,
	type LqRowMenuEvent,
	type LqRowMenuState
} from '../components/shared/listPattern';
import type { LqRowMenuItem } from '../components/shared/types';

// Server render wraps output in hydration comments; drop them.
const markupOf = (html: string) => html.replace(/<!--[^>]*-->/g, '');

function menuItems() {
	const fork = vi.fn();
	const del = vi.fn();
	const archive = vi.fn();
	const items: LqRowMenuItem[] = [
		{ id: 'fork', label: 'Fork as my own', onSelect: fork },
		{ id: 'archive', label: 'Archive', destructive: true, onSelect: archive },
		{ id: 'delete', label: 'Delete', destructive: true, onSelect: del, confirmLabel: 'Delete skill' },
		{ id: 'export', label: 'Export', disabled: true, onSelect: vi.fn() }
	];
	return { items, fork, del, archive };
}

type Timeless<E> = E extends { at: number } ? Omit<E, 'at'> & { at?: number } : E;

/**
 * Run events through the reducer as the component does: fire what it says.
 * An event without `at` happens a second after the one before, as a person
 * choosing deliberately would.
 */
function drive(items: LqRowMenuItem[], events: Timeless<LqRowMenuEvent>[]) {
	let state: LqRowMenuState = LQ_ROW_MENU_IDLE;
	const closes: boolean[] = [];
	let clock = 0;
	for (const timeless of events) {
		clock = 'at' in timeless && timeless.at !== undefined ? timeless.at : clock + 1000;
		const event = { ...timeless, at: clock } as LqRowMenuEvent;
		const step = rowMenuStep(state, event, items);
		state = step.state;
		closes.push(step.close);
		step.fire?.onSelect();
	}
	return { state, closes };
}

describe('LqRowMenu: destructive entries confirm before they fire (C29)', () => {
	it('fires an ordinary entry on Enter and closes the menu', () => {
		const { items, fork } = menuItems();
		const { state, closes } = drive(items, [{ type: 'select', item: items[0] }]);
		expect(fork).toHaveBeenCalledTimes(1);
		expect(state).toEqual(LQ_ROW_MENU_IDLE);
		expect(closes).toEqual([true]);
	});

	it('arms Delete on Enter without firing it, and keeps the menu open', () => {
		const { items, del } = menuItems();
		const { state, closes } = drive(items, [{ type: 'select', item: items[2] }]);
		expect(del).not.toHaveBeenCalled();
		expect(state).toEqual({ view: 'confirm', itemId: 'delete', armedAt: 1000 });
		expect(closes).toEqual([false]);
	});

	it('ignores the second click of a double-click, then confirms on a deliberate one', () => {
		const { items, archive } = menuItems();
		// The confirming entry is drawn where Archive was; a double-click on
		// Archive lands its second click there about 100 ms later.
		const quick = drive(items, [
			{ type: 'select', item: items[1], at: 5000 },
			{ type: 'confirm', at: 5000 + 100 },
			{ type: 'confirm', at: 5000 + LQ_ROW_MENU_CONFIRM_DELAY - 1 }
		]);
		expect(archive).not.toHaveBeenCalled();
		expect(quick.state).toEqual({ view: 'confirm', itemId: 'archive', armedAt: 5000 });
		expect(quick.closes).toEqual([false, false, false]);
		drive(items, [
			{ type: 'select', item: items[1], at: 5000 },
			{ type: 'confirm', at: 5000 + LQ_ROW_MENU_CONFIRM_DELAY }
		]);
		expect(archive).toHaveBeenCalledTimes(1);
	});

	it('fires Delete exactly once on Enter on the confirming entry', () => {
		const { items, del, archive } = menuItems();
		const { state, closes } = drive(items, [
			{ type: 'select', item: items[2] },
			{ type: 'confirm' },
			{ type: 'confirm' }
		]);
		expect(del).toHaveBeenCalledTimes(1);
		expect(archive).not.toHaveBeenCalled();
		expect(state).toEqual(LQ_ROW_MENU_IDLE);
		expect(closes).toEqual([false, true, false]);
	});

	it('treats Archive the same way', () => {
		const { items, archive } = menuItems();
		drive(items, [{ type: 'select', item: items[1] }]);
		expect(archive).not.toHaveBeenCalled();
		drive(items, [{ type: 'select', item: items[1] }, { type: 'confirm' }]);
		expect(archive).toHaveBeenCalledTimes(1);
	});

	it.each([
		['Cancel', { type: 'cancel' as const }],
		['Escape, Tab away or a click outside', { type: 'close' as const }]
	])('disarms on %s, fires nothing, and a reopened menu is not still armed', (_way, exit) => {
		const { items, del } = menuItems();
		const { state, closes } = drive(items, [
			{ type: 'select', item: items[2] },
			exit,
			// The menu opens again and the confirming entry is somehow chosen:
			// with nothing armed it does nothing.
			{ type: 'confirm' }
		]);
		expect(del).not.toHaveBeenCalled();
		expect(state).toEqual(LQ_ROW_MENU_IDLE);
		expect(closes).toEqual([false, true, false]);
	});

	it('ignores a disabled entry and a confirm with nothing armed', () => {
		const { items } = menuItems();
		const disabled = items[3];
		const { state, closes } = drive(items, [{ type: 'select', item: disabled }, { type: 'confirm' }]);
		expect(disabled.onSelect).not.toHaveBeenCalled();
		expect(state).toEqual(LQ_ROW_MENU_IDLE);
		expect(closes).toEqual([false, false]);
	});

	it('fires nothing if the armed entry has gone when confirmed', () => {
		const { items, del } = menuItems();
		const armed = rowMenuStep(LQ_ROW_MENU_IDLE, { type: 'select', item: items[2], at: 0 }, items)
			.state;
		const step = rowMenuStep(armed, { type: 'confirm', at: 1000 }, items.slice(0, 2));
		expect(step.fire).toBeNull();
		expect(step.close).toBe(true);
		expect(del).not.toHaveBeenCalled();
	});

	it('words the question and the button from the subject', () => {
		const { items } = menuItems();
		expect(rowMenuConfirmTitle(items[2], 'NDA Review')).toBe('Delete “NDA Review”?');
		expect(rowMenuConfirmTitle(items[2], '')).toBe('Delete?');
		expect(rowMenuConfirmTitle({ ...items[2], confirmTitle: 'Delete for everyone?' }, 'X')).toBe(
			'Delete for everyone?'
		);
		expect(rowMenuTriggerLabel('NDA Review')).toBe('More actions for NDA Review');
		expect(rowMenuTriggerLabel('')).toBe('More actions');
	});
});

describe('LqRowMenu renders a menu button and its two views', () => {
	it('closed: a named menu button that says it has a menu and is collapsed', () => {
		const { items } = menuItems();
		const html = markupOf(
			render(LqRowMenu, {
				props: { items, subject: 'NDA Review', class: 'caller-class', 'data-testid': 'row-menu' }
			}).body
		);
		const button = html.match(/<button\b[^>]*>/)?.[0] ?? '';
		for (const text of [
			'aria-haspopup="menu"',
			'aria-expanded="false"',
			'aria-label="More actions for NDA Review"',
			'data-testid="row-menu"',
			'lq-row-menu-trigger',
			'caller-class',
			'type="button"'
		])
			expect(button).toContain(text);
		expect(html).not.toContain('role="menu"');
		expect(render(LqRowMenu, { props: { items, 'aria-label': 'Own name' } }).body).toContain(
			'aria-label="Own name"'
		);
	});

	it('open: the entries as menu items, none of them red', () => {
		const { items } = menuItems();
		// A portal renders nothing on the server; render the menu in place.
		const html = markupOf(
			render(LqRowMenu, { props: { items, subject: 'NDA', open: true, portal: false } }).body
		);
		expect(html).toContain('aria-expanded="true"');
		expect(html).toContain('role="menu"');
		expect(html.match(/role="menuitem"/g)).toHaveLength(4);
		for (const label of ['Fork as my own', 'Archive', 'Delete', 'Export']) expect(html).toContain(label);
		expect(html).not.toContain('lq-row-menu-item-danger');
		expect(html).toMatch(/role="menuitem"[^>]*aria-disabled="true"[^>]*>Export|aria-disabled="true"/);
	});

	it('confirming: only the question, the red confirming entry and Cancel', () => {
		const { items } = menuItems();
		const html = markupOf(
			render(LqRowMenu, {
				props: { items, subject: 'NDA Review', open: true, confirmId: 'delete', portal: false }
			}).body
		);
		expect(html).toContain('role="group"');
		expect(html).toContain('Delete “NDA Review”?');
		const entries = html.match(/<div[^>]*role="menuitem"[^>]*>[^<]*/g) ?? [];
		expect(entries).toHaveLength(2);
		expect(entries[0]).toContain('lq-row-menu-item-danger');
		expect(entries[0]).toContain('Delete skill');
		expect(entries[1]).toContain('Cancel');
		expect(entries[1]).not.toContain('lq-row-menu-item-danger');
		expect(html).not.toContain('Fork as my own');
		// The group is named by the question, so a screen reader hears it.
		const group = html.match(/<div[^>]*class="lq-row-menu-confirm[^>]*>/)?.[0] ?? '';
		expect(group).toContain('role="group"');
		const groupLabel = group.match(/aria-labelledby="([^"]+)"/)?.[1];
		expect(groupLabel).toBeTruthy();
		expect(html).toMatch(new RegExp(`id="${groupLabel}"[^>]*>\\s*Delete “NDA Review”\\?`));
	});
});

describe('LqFilterSelect: a labelled single-select dropdown (C42)', () => {
	const options = [
		{ value: 'all', label: 'All' },
		{ value: 'active', label: 'Active' },
		{ value: 'archived', label: 'Archived' }
	];

	it('shows the chosen option, or the first when the value is unknown', () => {
		expect(filterSelected(options, 'archived')?.label).toBe('Archived');
		expect(filterSelected(options, 'gone')?.label).toBe('All');
		expect(filterSelected(options, undefined)?.label).toBe('All');
		expect(filterSelected([], 'x')).toBeUndefined();
		expect(filterTriggerLabel('Status', options, 'active')).toBe('Status: Active');
		expect(filterTriggerLabel('Status', [], 'x')).toBe('Status');
	});

	it('closed: a pill button named "Status: Active" that opens a listbox', () => {
		const html = markupOf(
			render(LqFilterSelect, {
				props: { label: 'Status', options, value: 'active', 'data-testid': 'status' }
			}).body
		);
		const button = html.match(/<button\b[^>]*>/)?.[0] ?? '';
		for (const text of [
			'aria-haspopup="listbox"',
			'aria-expanded="false"',
			'aria-label="Status: Active"',
			'data-testid="status"',
			'lq-filter-select'
		])
			expect(button).toContain(text);
		expect(html).toMatch(/lq-filter-select-label[^>]*>Status</);
		expect(html).toMatch(/lq-filter-select-value[^>]*>Active</);
		expect(html).not.toContain('role="listbox"');
	});

	it('open: every option, the chosen one selected', () => {
		const html = markupOf(
			render(LqFilterSelect, {
				props: { label: 'Status', options, value: 'archived', open: true, portal: false }
			}).body
		);
		expect(html).toContain('role="listbox"');
		const opts = html.match(/<div[^>]*role="option"[^>]*>/g) ?? [];
		expect(opts).toHaveLength(3);
		expect(opts.filter((o) => o.includes('aria-selected="true"'))).toHaveLength(1);
		expect(opts.find((o) => o.includes('aria-selected="true"'))).toContain('data-value="archived"');
	});

	it('defaults to the first option and the row is a labelled group', () => {
		expect(render(LqFilterSelect, { props: { label: 'Access', options } }).body).toContain(
			'aria-label="Access: All"'
		);
		const row = markupOf(render(LqFilterRow, { props: { label: 'Filter matters' } }).body);
		expect(row).toMatch(/<div[^>]*role="group"[^>]*aria-label="Filter matters"/);
	});
});

describe('LqPillCell: one line of pills, then "+N" (C41)', () => {
	const pill = 60;
	const gap = 6;
	const more = () => 30;

	it('shows nothing for no pills', () => {
		expect(fitPillCount([], 500, gap, more)).toBe(0);
	});

	it('shows every pill when they exactly fit, with no "+N"', () => {
		const widths = [pill, pill, pill];
		expect(fitPillCount(widths, 3 * pill + 2 * gap, gap, more)).toBe(3);
	});

	it('folds the rest into "+N", reserving room for "+N" itself', () => {
		const widths = [pill, pill, pill, pill];
		// All four need 258. Three plus "+1" need 3*60 + 2*6 + 6 + 30 = 228;
		// two plus "+2" need 60 + 6 + 60 + 6 + 30 = 162.
		expect(fitPillCount(widths, 257, gap, more)).toBe(3);
		expect(fitPillCount(widths, 228, gap, more)).toBe(3);
		expect(fitPillCount(widths, 227, gap, more)).toBe(2);
		// Room for three pills but not for "+1" after them: two show.
		expect(fitPillCount(widths, 3 * pill + 2 * gap, gap, more)).toBe(2);
	});

	it('always shows the first pill, even when it alone does not fit', () => {
		expect(fitPillCount([300, 40], 100, gap, more)).toBe(1);
		expect(fitPillCount([300], 100, gap, more)).toBe(1);
	});

	it('never shows more than max, and max reserves "+N" too', () => {
		expect(fitPillCount([10, 10, 10, 10], 1000, gap, more, 2)).toBe(2);
		expect(fitPillCount([10, 10], 1000, gap, more, 5)).toBe(2);
		expect(fitPillCount([10, 10, 10], 1000, gap, more, 0)).toBe(1);
	});

	it('names the hidden pills for screen readers', () => {
		expect(pillOverflowLabel(['Larkspur', 'Handbook'], 'matters')).toBe(
			'2 more matters: Larkspur, Handbook'
		);
		expect(pillOverflowLabel(['nda'])).toBe('1 more: nda');
	});

	const labels = ['Kestrel', 'Larkspur', 'Handbook', 'Halden'].map((label) => ({ label }));
	const visiblePills = (html: string) =>
		(html.split('lq-pillcell-measure')[0].match(/class="lq-pill /g) ?? []).length;

	it('renders no pills and no "+N" with zero items, and the empty text if given', () => {
		const html = markupOf(render(LqPillCell, { props: { items: [], emptyText: 'None' } }).body);
		expect(html).toContain('None');
		expect(html).not.toContain('<button');
		expect(html).not.toContain('lq-pill ');
		expect(markupOf(render(LqPillCell, { props: { items: [] } }).body)).not.toContain('None');
	});

	it('renders two pills with the same label (two tags called "contracts")', () => {
		const html = markupOf(
			render(LqPillCell, { props: { items: [{ label: 'contracts' }, { label: 'contracts' }] } }).body
		);
		expect(visiblePills(html)).toBe(2);
	});

	it('renders every pill and no "+N" when they all fit', () => {
		const html = markupOf(render(LqPillCell, { props: { items: labels, max: 4 } }).body);
		expect(visiblePills(html)).toBe(4);
		expect(html).not.toContain('<button');
	});

	it('renders the first pills and a "+N" button that names the rest when they overflow', () => {
		const html = markupOf(
			render(LqPillCell, { props: { items: labels, max: 2, noun: 'matters' } }).body
		);
		expect(visiblePills(html)).toBe(2);
		const button = html.match(/<button\b[^>]*>[^<]*<\/button>/)?.[0] ?? '';
		expect(button).toContain('>+2</button>');
		expect(button).toContain('type="button"');
		expect(button).toContain('aria-label="2 more matters: Handbook, Halden"');
		expect(button).toContain('title="2 more matters: Handbook, Halden"');
		// The measuring copy holds every pill and is hidden from screen readers.
		expect(html).toMatch(/class="lq-pillcell-measure[^"]*" aria-hidden="true"/);
		expect((html.split('lq-pillcell-measure')[1].match(/class="lq-pill /g) ?? []).length).toBe(4);
	});
});

describe('LqTable, LqSearchRow and LqListCount compose the list (C24, C48, C52)', () => {
	it('renders a real table: a caption, column headers with scope, a row header', () => {
		const html = markupOf(render(ListPatternTable, { props: {} }).body);
		expect(html).toMatch(/<table[^>]*data-testid="table"[^>]*class="lq-table lq-table-md\b/);
		expect(html).toMatch(/<caption[^>]*lq-table-caption-hidden[^>]*>Matters<\/caption>/);
		expect(html.match(/<th[^>]*scope="col"/g)).toHaveLength(3);
		expect(html.match(/<th[^>]*scope="row"/g)).toHaveLength(2);
		expect(html).toMatch(/<th[^>]*scope="col"[^>]*style="width: 90px; text-align: end;"[^>]*>\s*Updated/);
		expect(html).toContain('<thead class="lq-table-head');
	});

	it('marks only the selected row, with aria-current', () => {
		const html = markupOf(render(ListPatternTable, { props: { selectedId: 'larkspur' } }).body);
		const rows = html.match(/<tr[^>]*data-row="[^"]+"[^>]*>/g) ?? [];
		expect(rows).toHaveLength(2);
		expect(rows[0]).not.toContain('aria-current');
		expect(rows[1]).toContain('aria-current="true"');
		expect(rows[1]).toContain('lq-table-row-selected');
		const none = markupOf(render(ListPatternTable, { props: { selectedId: '' } }).body);
		expect(none).not.toContain('aria-current');
	});

	it('keeps a hidden header row for screen readers', () => {
		const html = markupOf(render(ListPatternTable, { props: { hideHead: true } }).body);
		expect(html).toContain('lq-table-head-hidden');
		expect(html.match(/<th[^>]*scope="col"/g)).toHaveLength(3);
	});

	it('puts a labelled search box first and the main action at its end', () => {
		const html = markupOf(render(ListPatternTable, { props: {} }).body);
		const row = html.slice(html.indexOf('lq-search-row'), html.indexOf('<table'));
		expect(row).toMatch(/<label class="lq-search-field[^"]*">/);
		expect(row).toMatch(/lq-search-label[^>]*>Search matters</);
		expect(row).toMatch(/<input[^>]*name="q"[^>]*type="search"|<input[^>]*type="search"[^>]*name="q"/);
		expect(row).toContain('placeholder="Search matters"');
		expect(row.indexOf('<input')).toBeLessThan(row.indexOf('data-testid="main-action"'));
		const plain = markupOf(render(ListPatternTable, { props: { withAction: false } }).body);
		expect(plain).toContain('placeholder="Search chats by title or text"');
		expect(plain).not.toContain('lq-search-action');
	});

	it('counts the list in a polite status line', () => {
		expect(countLabel(0, 'matter')).toBe('0 matters');
		expect(countLabel(1, 'matter')).toBe('1 matter');
		expect(countLabel(12, 'knowledge base')).toBe('12 knowledge bases');
		expect(countLabel(2, 'saved prompt')).toBe('2 saved prompts');
		expect(countLabel(3, 'person', 'people')).toBe('3 people');
		const html = markupOf(render(LqListCount, { props: { count: 1, noun: 'matter' } }).body);
		expect(html).toMatch(/<p[^>]*role="status"[^>]*>1 matter<\/p>/);
		expect(html).toContain('aria-atomic="true"');
	});
});

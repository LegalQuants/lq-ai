/**
 * The list-pattern primitives (interface redesign S2-3; gap list A: "list
 * pattern", "⋯ menu", "+N"; C24, C29, C41, C42, C48, C52).
 *
 * Like the other web tests this runs without a DOM: the components render on
 * the server, and every decision they make is a pure function in
 * `listPattern.ts` that they only call (LqRowMenu's whole state, including
 * when it arms, closes and disarms, is `rowMenuInit` / `rowMenuSync` /
 * `rowMenuDispatch`). Key presses reach that logic through bits-ui (Enter or
 * Space on an entry is a `select`, on the confirming entry a `confirm` with
 * `pointer: false`; Escape, Tab away or a click outside closes the menu), so
 * the keyboard paths are tested as those events. Moving between entries with
 * the arrow keys and focus returning to the button are bits-ui's own; they
 * were checked by hand in the review fixture, not here.
 */
import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import LqRowMenu from '../components/shared/LqRowMenu.svelte';
import LqFilterSelect from '../components/shared/LqFilterSelect.svelte';
import LqFilterRow from '../components/shared/LqFilterRow.svelte';
import LqPillCell from '../components/shared/LqPillCell.svelte';
import LqListCount from '../components/shared/LqListCount.svelte';
import ListPatternTable from './fixtures/ListPatternTable.svelte';
import {
	LQ_PILL_CELL_GAP,
	LQ_ROW_MENU_CONFIRM_DELAY,
	LQ_ROW_MENU_IDLE,
	LQ_ROW_MENU_UNLATCHED,
	countLabel,
	filterChoiceTakes,
	filterKeyTypesAhead,
	filterMayOpen,
	filterNormalisedValue,
	filterSelected,
	filterTriggerLabel,
	filterValueCorrection,
	firstPillCut,
	fitPillCount,
	nounFor,
	pillCardLabels,
	pillOverflowLabel,
	rowMenuAccepts,
	rowMenuArmed,
	rowMenuClosesOnSelect,
	rowMenuConfirmId,
	rowMenuConfirmTitle,
	rowMenuDispatch,
	rowMenuHoldsOutside,
	rowMenuInit,
	rowMenuLatch,
	rowMenuShownConfirm,
	rowMenuStep,
	rowMenuSync,
	rowMenuTriggerLabel,
	rowMenuFloor,
	LQ_ROW_MENU_FLOOR_MAX,
	LQ_ROW_MENU_FLOOR_RESERVE,
	type LqRowMenuEvent,
	type LqRowMenuLatch,
	type LqRowMenuModel
} from '../components/shared/listPattern';
import type { LqRowMenuItem } from '../components/shared/types';

const here = dirname(fileURLToPath(import.meta.url));

// Server render wraps output in hydration comments; drop them.
const markupOf = (html: string) => html.replace(/<!--[^>]*-->/g, '');

function menuItems() {
	const fork = vi.fn();
	const del = vi.fn();
	const archive = vi.fn();
	const items: LqRowMenuItem[] = [
		{ id: 'fork', label: 'Fork as my own', onSelect: fork },
		{ id: 'archive', label: 'Archive', destructive: true, onSelect: archive },
		{
			id: 'delete',
			label: 'Delete',
			destructive: true,
			onSelect: del,
			confirmLabel: 'Delete skill'
		},
		{ id: 'export', label: 'Export', disabled: true, onSelect: vi.fn() }
	];
	return { items, fork, del, archive };
}

type Timeless<E> = E extends { pointer: boolean }
	? Omit<E, 'at' | 'pointer'> & { at?: number; pointer?: boolean }
	: E extends { at: number }
		? Omit<E, 'at'> & { at?: number }
		: E;
type Step =
	| Timeless<LqRowMenuEvent>
	/** The page sets the bound `open` (or bits-ui does, on Escape or a click outside). */
	| { type: 'setOpen'; open: boolean }
	/** The page passes new `items`. */
	| { type: 'setItems'; items: LqRowMenuItem[] };

/**
 * Drive the menu exactly as LqRowMenu does: `rowMenuInit`, then
 * `rowMenuDispatch` for the menu's own events and `rowMenuSync` for what the
 * page binds, firing what dispatch says. An event without `at` happens a
 * second after the one before; a confirm without `pointer` is a key press.
 */
function drive(startItems: LqRowMenuItem[], steps: Step[], open = true) {
	let items = startItems;
	let model: LqRowMenuModel = rowMenuInit(open, null, items);
	let clock = 0;
	const after: LqRowMenuItem[] = [];
	const focusCancel: boolean[] = [];
	for (const step of steps) {
		if (step.type === 'setOpen') {
			model = rowMenuSync(model, step.open, items);
			continue;
		}
		if (step.type === 'setItems') {
			items = step.items;
			model = rowMenuSync(model, model.open, items);
			continue;
		}
		clock = 'at' in step && step.at !== undefined ? step.at : clock + 1000;
		const event = (
			step.type === 'confirm'
				? { ...step, pointer: step.pointer ?? false, at: clock }
				: step.type === 'select' || step.type === 'cancel'
					? { ...step, at: clock }
					: step
		) as LqRowMenuEvent;
		const result = rowMenuDispatch(model, event, items);
		model = result.model;
		focusCancel.push(result.focusCancel);
		result.fire?.onSelect();
		if (result.fire && result.afterConfirm) after.push(result.fire);
	}
	return { model, after, focusCancel, items };
}

describe('LqRowMenu: destructive entries confirm before they fire (C29)', () => {
	it('fires an ordinary entry on Enter, closes the menu, and calls no after-confirm', () => {
		const { items, fork } = menuItems();
		const { model, after } = drive(items, [{ type: 'select', item: items[0] }]);
		expect(fork).toHaveBeenCalledTimes(1);
		expect(model).toEqual({ open: false, state: LQ_ROW_MENU_IDLE });
		expect(after).toEqual([]);
	});

	it('arms Delete on Enter without firing it, keeps the menu open and focuses Cancel', () => {
		const { items, del } = menuItems();
		const { model, focusCancel } = drive(items, [{ type: 'select', item: items[2] }]);
		expect(del).not.toHaveBeenCalled();
		expect(model).toEqual({
			open: true,
			state: { view: 'confirm', itemId: 'delete', armedAt: 1000 }
		});
		expect(focusCancel).toEqual([true]);
	});

	it('lets bits-ui close the menu on an ordinary entry only, never on a destructive one', () => {
		const { items } = menuItems();
		expect(items.map(rowMenuClosesOnSelect)).toEqual([true, false, false, true]);
	});

	it('fires Delete exactly once on the confirming entry, then calls onAfterConfirm', () => {
		const { items, del, archive } = menuItems();
		const { model, after } = drive(items, [
			{ type: 'select', item: items[2] },
			{ type: 'confirm' },
			{ type: 'confirm' }
		]);
		expect(del).toHaveBeenCalledTimes(1);
		expect(archive).not.toHaveBeenCalled();
		expect(model).toEqual({ open: false, state: LQ_ROW_MENU_IDLE });
		expect(after.map((item) => item.id)).toEqual(['delete']);
	});

	it('confirms at once by keyboard (Up, then Enter), however soon after arming', () => {
		const { items, archive } = menuItems();
		drive(items, [
			{ type: 'select', item: items[1], at: 5000 },
			{ type: 'confirm', at: 5001, pointer: false }
		]);
		expect(archive).toHaveBeenCalledTimes(1);
	});

	it('ignores the second click of a double-click, then confirms on a deliberate click', () => {
		const { items, archive } = menuItems();
		// The confirming entry is drawn where Archive was; a double-click on
		// Archive lands its second click there about 100 ms later.
		const quick = drive(items, [
			{ type: 'select', item: items[1], at: 5000 },
			{ type: 'confirm', at: 5100, pointer: true },
			{ type: 'confirm', at: 5000 + LQ_ROW_MENU_CONFIRM_DELAY - 1, pointer: true }
		]);
		expect(archive).not.toHaveBeenCalled();
		expect(quick.model).toEqual({
			open: true,
			state: { view: 'confirm', itemId: 'archive', armedAt: 5000 }
		});
		drive(items, [
			{ type: 'select', item: items[1], at: 5000 },
			{ type: 'confirm', at: 5000 + LQ_ROW_MENU_CONFIRM_DELAY, pointer: true }
		]);
		expect(archive).toHaveBeenCalledTimes(1);
	});

	it('ignores a click on Cancel within the delay, so the confirmation stays shown', () => {
		const { items, archive } = menuItems();
		// A double-click on Archive whose second click lands on Cancel, just below.
		const quick = drive(items, [
			{ type: 'select', item: items[1], at: 5000 },
			{ type: 'cancel', at: 5100, pointer: true },
			{ type: 'cancel', at: 5000 + LQ_ROW_MENU_CONFIRM_DELAY - 1, pointer: true }
		]);
		expect(archive).not.toHaveBeenCalled();
		expect(quick.model).toEqual({
			open: true,
			state: { view: 'confirm', itemId: 'archive', armedAt: 5000 }
		});
		// A deliberate click after the delay cancels.
		const later = drive(items, [
			{ type: 'select', item: items[1], at: 5000 },
			{ type: 'cancel', at: 5000 + LQ_ROW_MENU_CONFIRM_DELAY, pointer: true }
		]);
		expect(later.model).toEqual({ open: false, state: LQ_ROW_MENU_IDLE });
		expect(archive).not.toHaveBeenCalled();
	});

	it('cancels at once by keyboard (Enter on Cancel, or Escape), however soon after arming', () => {
		const { items, archive } = menuItems();
		const enter = drive(items, [
			{ type: 'select', item: items[1], at: 5000 },
			{ type: 'cancel', at: 5001, pointer: false }
		]);
		expect(enter.model).toEqual({ open: false, state: LQ_ROW_MENU_IDLE });
		const escape = drive(items, [{ type: 'select', item: items[1], at: 5000 }, { type: 'close' }]);
		expect(escape.model).toEqual({ open: false, state: LQ_ROW_MENU_IDLE });
		expect(archive).not.toHaveBeenCalled();
	});

	it.each([
		['Cancel', [{ type: 'cancel' as const }]],
		['Escape, Tab away or a click outside', [{ type: 'close' as const }]],
		['the page setting the bound open to false', [{ type: 'setOpen' as const, open: false }]]
	])('disarms on %s, and a reopened menu is not armed', (_way, exit) => {
		const { items, del } = menuItems();
		const { model } = drive(items, [
			{ type: 'select', item: items[2] },
			...(exit as Step[]),
			{ type: 'setOpen', open: true },
			// One click on where the confirming entry was: with nothing armed it
			// does nothing, and certainly does not delete.
			{ type: 'confirm', pointer: true }
		]);
		expect(del).not.toHaveBeenCalled();
		expect(model.state).toEqual(LQ_ROW_MENU_IDLE);
	});

	it('disarms when the armed entry leaves the items, and the list works again', () => {
		const { items, del, fork } = menuItems();
		const withoutDelete = items.filter((item) => item.id !== 'delete');
		const { model } = drive(items, [
			{ type: 'select', item: items[2] },
			{ type: 'setItems', items: withoutDelete },
			{ type: 'select', item: items[0] }
		]);
		expect(del).not.toHaveBeenCalled();
		expect(fork).toHaveBeenCalledTimes(1);
		expect(model.state).toEqual(LQ_ROW_MENU_IDLE);
	});

	it('disarms when the armed entry becomes disabled', () => {
		const { items } = menuItems();
		const armed = drive(items, [{ type: 'select', item: items[1] }]).model;
		const disabled = items.map((item) =>
			item.id === 'archive' ? { ...item, disabled: true } : item
		);
		expect(rowMenuSync(armed, true, disabled).state).toEqual(LQ_ROW_MENU_IDLE);
		expect(rowMenuSync(armed, true, items)).toBe(armed);
	});

	it('ignores a disabled entry and a confirm with nothing armed', () => {
		const { items } = menuItems();
		const disabled = items[3];
		const { model } = drive(items, [{ type: 'select', item: disabled }, { type: 'confirm' }]);
		expect(disabled.onSelect).not.toHaveBeenCalled();
		expect(model).toEqual({ open: true, state: LQ_ROW_MENU_IDLE });
	});

	it('fires nothing if the armed entry has gone when confirmed', () => {
		const { items, del } = menuItems();
		const armed = rowMenuStep(
			LQ_ROW_MENU_IDLE,
			{ type: 'select', item: items[2], at: 0 },
			items
		).state;
		const step = rowMenuStep(
			armed,
			{ type: 'confirm', at: 1000, pointer: false },
			items.slice(0, 2)
		);
		expect(step.fire).toBeNull();
		expect(step.close).toBe(true);
		expect(del).not.toHaveBeenCalled();
	});

	it('starts from the page: a given confirmId is armed only while open, and not held back', () => {
		const { items, archive } = menuItems();
		const open = rowMenuInit(true, 'archive', items);
		expect(rowMenuConfirmId(open)).toBe('archive');
		expect(rowMenuArmed(open, items)?.id).toBe('archive');
		const result = rowMenuDispatch(open, { type: 'confirm', at: 0, pointer: true }, items);
		result.fire?.onSelect();
		expect(archive).toHaveBeenCalledTimes(1);
		expect(rowMenuConfirmId(rowMenuInit(false, 'archive', items))).toBeNull();
		expect(rowMenuConfirmId(rowMenuInit(true, 'gone', items))).toBeNull();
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

describe('row menu confirmation and destructive styling (ADR 0045 §C)', () => {
	it.each([
		[false, false, false],
		[true, false, true],
		[false, true, true],
		[true, true, true]
	])('confirm=%s destructive=%s requires confirmation=%s', (confirm, destructive, required) => {
		const item = { id: 'action', label: 'Action', confirm, destructive, onSelect: vi.fn() };
		const items = [item];
		const step = rowMenuStep(LQ_ROW_MENU_IDLE, { type: 'select', item, at: 0 }, items);
		expect(rowMenuClosesOnSelect(item)).toBe(!required);
		expect(step.close).toBe(!required);
		expect(step.fire).toBe(required ? null : item);
		if (!required) return;
		expect(rowMenuStep(step.state, { type: 'confirm', at: 1, pointer: false }, items).fire).toBe(
			item
		);
		const html = render(LqRowMenu, {
			props: { rowId: 'a', items, open: true, confirmId: item.id, portal: false }
		}).body;
		expect(html).toContain('data-lq-confirm');
		expect(html.includes('lq-row-menu-item-danger')).toBe(destructive);
	});
});

describe('LqRowMenu renders a menu button and its two views', () => {
	it('closed: a named menu button that says it has a menu and is collapsed', () => {
		const { items } = menuItems();
		const html = markupOf(
			render(LqRowMenu, {
				props: {
					rowId: 'nda',
					items,
					subject: 'NDA Review',
					class: 'caller-class',
					'data-testid': 'row-menu'
				}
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
		expect(
			render(LqRowMenu, { props: { rowId: 'nda', items, 'aria-label': 'Own name' } }).body
		).toContain('aria-label="Own name"');
	});

	it('open: the entries as menu items, none of them red, Export disabled', () => {
		const { items } = menuItems();
		// A portal renders nothing on the server; render the menu in place.
		const html = markupOf(
			render(LqRowMenu, {
				props: { rowId: 'nda', items, subject: 'NDA', open: true, portal: false }
			}).body
		);
		expect(html).toContain('aria-expanded="true"');
		expect(html).toContain('role="menu"');
		const entries = html.match(/<div[^>]*role="menuitem"[^>]*>[^<]*/g) ?? [];
		expect(entries.map((entry) => entry.replace(/^.*>/, '').trim())).toEqual([
			'Fork as my own',
			'Archive',
			'Delete',
			'Export'
		]);
		expect(html).not.toContain('lq-row-menu-item-danger');
		expect(entries[3]).toContain('aria-disabled="true"');
		expect(entries.slice(0, 3).join('')).not.toContain('aria-disabled="true"');
	});

	it('confirming: only the question, the red confirming entry and Cancel', () => {
		const { items } = menuItems();
		const html = markupOf(
			render(LqRowMenu, {
				props: {
					rowId: 'nda',
					items,
					subject: 'NDA Review',
					open: true,
					confirmId: 'delete',
					portal: false
				}
			}).body
		);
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

	it('shows the list, not a stale confirmation, when the page opens it with an unknown confirmId', () => {
		const { items } = menuItems();
		const html = markupOf(
			render(LqRowMenu, {
				props: { rowId: 'nda', items, subject: 'X', open: true, confirmId: 'gone', portal: false }
			}).body
		);
		expect(html.match(/role="menuitem"/g)).toHaveLength(4);
		expect(html).not.toContain('lq-row-menu-confirm');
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

	it('moves the bound value onto the option it shows, also when options change', () => {
		expect(filterNormalisedValue(options, 'active')).toBe('active');
		expect(filterNormalisedValue(options, 'gone')).toBe('all');
		expect(filterNormalisedValue(options, undefined)).toBe('all');
		// The page drops "archived" from the options while it is chosen.
		const fewer = options.filter((option) => option.value !== 'archived');
		expect(filterNormalisedValue(fewer, 'archived')).toBe('all');
		expect(filterNormalisedValue([], 'x')).toBe('');
	});

	it('corrects (and so reports through onValueChange) only a value that is not an option', () => {
		expect(filterValueCorrection(options, 'gone')).toBe('all');
		expect(filterValueCorrection(options, '')).toBe('all');
		expect(filterValueCorrection(options, 'active')).toBeNull();
		expect(filterValueCorrection([], '')).toBeNull();
		const fewer = options.filter((option) => option.value !== 'archived');
		expect(filterValueCorrection(fewer, 'archived')).toBe('all');
	});

	it('only printed characters type ahead on the closed pill, never named keys like Tab', () => {
		for (const key of ['t', 'T', '1', ' ']) expect(filterKeyTypesAhead(key), key).toBe(true);
		for (const key of ['Tab', 'Shift', 'Escape', 'Enter', 'ArrowDown', 'Home', 'F5', 'Meta']) {
			expect(filterKeyTypesAhead(key), key).toBe(false);
		}
		// The pill applies the rule: its keydown marks a named key, and a choice
		// made while one is down is put back instead of reaching the binding.
		// (No DOM here, so this reads the wiring; the browser check covers it.)
		const src = readFileSync(
			join(dirname(fileURLToPath(import.meta.url)), '../components/shared/LqFilterSelect.svelte'),
			'utf8'
		);
		expect(src).toMatch(/<Select\.Trigger[\s\S]*?onkeydown=\{onTriggerKeydown\}/);
		expect(src).toMatch(/if \(open \|\| filterKeyTypesAhead\(event\.key\)\) return;/);
		expect(src).toMatch(
			/function handleValueChange[\s\S]*?if \(!filterChoiceTakes\(busy, namedKeyDown\)\) \{[\s\S]*?return;/
		);
		expect(src).toContain('bind:value={rootValue}');
	});

	it('a busy pill (its list reloading) ignores a choice and does not open, but keeps focus', () => {
		expect(filterChoiceTakes(false, false)).toBe(true);
		expect(filterChoiceTakes(true, false)).toBe(false);
		expect(filterChoiceTakes(false, true)).toBe(false);
		expect(filterChoiceTakes(true, true)).toBe(false);
		expect(filterMayOpen(false)).toBe(true);
		expect(filterMayOpen(true)).toBe(false);

		const src = readFileSync(
			join(dirname(fileURLToPath(import.meta.url)), '../components/shared/LqFilterSelect.svelte'),
			'utf8'
		);
		expect(src).toContain('$: if (open && !filterMayOpen(busy)) open = false;');
		expect(src).toMatch(/<Select\.Trigger[\s\S]*?aria-disabled=\{busy \? 'true' : undefined\}/);
	});

	it('marks a busy pill aria-disabled, not disabled, so it stays focusable', () => {
		const html = markupOf(
			render(LqFilterSelect, {
				props: { label: 'Status', options, value: 'active', busy: true }
			}).body
		);
		const button = html.match(/<button\b[^>]*>/)?.[0] ?? '';
		expect(button).toContain('aria-disabled="true"');
		expect(button).not.toMatch(/\sdisabled(=|\s|>)/);
		expect(button).not.toContain('data-disabled');
	});

	it('the pages mark the pill being used busy while its list reloads, never disabled', () => {
		const read = (path: string) =>
			readFileSync(join(dirname(fileURLToPath(import.meta.url)), path), 'utf8');
		const chats = read('../components/AllChats.svelte');
		const matters = read('../../../routes/lq-ai/matters/+page.svelte');
		for (const id of ['lq-ai-chats-filter-matter', 'lq-ai-chats-filter-status']) {
			const pill = chats.match(new RegExp(`<LqFilterSelect[^>]*data-testid="${id}"`))?.[0] ?? '';
			expect(pill, id).toContain('busy={loading || creating}');
			expect(pill, id).not.toContain('disabled=');
		}
		const status =
			matters.match(/<LqFilterSelect[^>]*data-testid="lq-ai-matters-filter-status"/)?.[0] ?? '';
		expect(status).toContain('busy={loading}');
		expect(status).not.toContain('disabled=');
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
	const gap = LQ_PILL_CELL_GAP;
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

	it('knows when the first pill is cut short, and lists it in the card then', () => {
		expect(firstPillCut([300, 40], 100, gap, more, 1)).toBe(true);
		expect(firstPillCut([300], 100, gap, more, 1)).toBe(true);
		expect(firstPillCut([60, 40], 100, gap, more, 1)).toBe(false); // 60 + 6 + 30 = 96 fits
		expect(firstPillCut([60, 40], 1000, gap, more, 2)).toBe(false);
		expect(pillCardLabels(['Kestrel', 'Larkspur', 'Halden'], 1, true)).toEqual([
			'Kestrel',
			'Larkspur',
			'Halden'
		]);
		expect(pillCardLabels(['Kestrel', 'Larkspur', 'Halden'], 1, false)).toEqual([
			'Larkspur',
			'Halden'
		]);
	});

	it('never shows more than max, and max reserves "+N" too', () => {
		expect(fitPillCount([10, 10, 10, 10], 1000, gap, more, 2)).toBe(2);
		expect(fitPillCount([10, 10], 1000, gap, more, 5)).toBe(2);
		expect(fitPillCount([10, 10, 10], 1000, gap, more, 0)).toBe(1);
	});

	it('names the hidden pills, starting with the visible "+N", in the right number', () => {
		expect(pillOverflowLabel(['Halden'], 'matter')).toBe('+1, 1 more matter: Halden');
		expect(pillOverflowLabel(['Larkspur', 'Handbook'], 'matter')).toBe(
			'+2, 2 more matters: Larkspur, Handbook'
		);
		expect(pillOverflowLabel(['a', 'b'], 'person', 'people')).toBe('+2, 2 more people: a, b');
		expect(pillOverflowLabel(['nda'])).toBe('+1, 1 more: nda');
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
			render(LqPillCell, { props: { items: [{ label: 'contracts' }, { label: 'contracts' }] } })
				.body
		);
		expect(visiblePills(html)).toBe(2);
	});

	it('renders every pill and no "+N" when they all fit', () => {
		const html = markupOf(render(LqPillCell, { props: { items: labels, max: 4 } }).body);
		expect(visiblePills(html)).toBe(4);
		expect(html).not.toContain('<button');
	});

	it('renders the first pills and a collapsed "+N" button that names the rest', () => {
		const html = markupOf(
			render(LqPillCell, { props: { items: labels, max: 2, noun: 'matter' } }).body
		);
		expect(visiblePills(html)).toBe(2);
		const button = html.match(/<button\b[^>]*>[^<]*<\/button>/)?.[0] ?? '';
		expect(button).toContain('>+2</button>');
		expect(button).toContain('type="button"');
		expect(button).toContain('aria-label="+2, 2 more matters: Handbook, Halden"');
		expect(button).toContain('aria-expanded="false"');
		expect(button).not.toContain('title=');
		// The card is not open, so it is not rendered.
		expect(html).not.toContain('lq-pillcell-card');
		// The measuring copy holds every pill and is hidden from screen readers.
		expect(html).toMatch(/class="lq-pillcell-measure[^"]*" aria-hidden="true"/);
		expect((html.split('lq-pillcell-measure')[1].match(/class="lq-pill /g) ?? []).length).toBe(4);
		// One gap for the measuring code and the CSS.
		expect(html).toContain(`--lq-pillcell-gap: ${LQ_PILL_CELL_GAP}px`);
	});
});

describe('LqTable, LqSearchRow and LqListCount compose the list (C24, C48, C52)', () => {
	it('renders a real table: a caption, column headers with scope, a row header', () => {
		const html = markupOf(render(ListPatternTable, { props: {} }).body);
		expect(html).toMatch(/<table[^>]*data-testid="table"[^>]*class="lq-table lq-table-md\b/);
		expect(html).toMatch(/<caption[^>]*lq-table-caption-hidden[^>]*>Matters<\/caption>/);
		expect(html.match(/<th[^>]*scope="col"/g)).toHaveLength(3);
		expect(html.match(/<th[^>]*scope="row"/g)).toHaveLength(2);
		expect(html).toMatch(
			/<th[^>]*scope="col"[^>]*style="width: 90px; text-align: end;"[^>]*>\s*Updated/
		);
	});

	it('sends class to the frame and other attributes to the table; the frame is not a region until it overflows', () => {
		const html = markupOf(render(ListPatternTable, { props: {} }).body);
		const frame = html.match(/<div[^>]*class="lq-table-frame[^"]*"[^>]*>/)?.[0] ?? '';
		expect(frame).toContain('fixture-frame');
		expect(frame).not.toContain('data-testid');
		// A server render cannot measure; the region and tab stop come on overflow.
		expect(frame).not.toContain('role="region"');
		expect(frame).not.toContain('tabindex');
	});

	it('scrolls sideways in its frame, as a named, focusable region when it overflows', () => {
		const source = readFileSync(
			join(here, '..', 'components', 'shared', 'LqTable', 'Root.svelte'),
			'utf8'
		);
		expect(source).toMatch(/\.lq-table-frame \{[^}]*overflow-x: auto;/);
		// Hidden text stays inside the scroller instead of widening the page.
		expect(source).toMatch(/\.lq-table-frame \{[^}]*position: relative;/);
		const html = markupOf(render(ListPatternTable, { props: {} }).body);
		expect(html).toMatch(/<table[^>]*style="min-width: 640px;"/);
		expect(source).toMatch(/role=\{overflowing && caption \? 'region' : undefined\}/);
		expect(source).toMatch(/aria-label=\{overflowing && caption \? caption : undefined\}/);
		expect(source).toMatch(/tabindex=\{overflowing \? 0 : undefined\}/);
		expect(source).toMatch(/\.lq-table-frame:focus-visible \{[^}]*outline: 2px solid/);
	});

	it('marks only the selected row, with aria-current', () => {
		const html = markupOf(render(ListPatternTable, { props: { selectedId: 'larkspur' } }).body);
		const rows = html.match(/<tr[^>]*data-row="[^"]+"[^>]*>/g) ?? [];
		expect(rows).toHaveLength(2);
		expect(rows[0]).not.toContain('aria-current');
		expect(rows[1]).toContain('aria-current="true"');
		const none = markupOf(render(ListPatternTable, { props: { selectedId: '' } }).body);
		expect(none.match(/<tr[^>]*aria-current/g)).toBeNull();
	});

	it('keeps a hidden header row for screen readers, clipped but still in the table', () => {
		const html = markupOf(render(ListPatternTable, { props: { hideHead: true } }).body);
		expect(html).toMatch(/<thead[^>]*lq-table-head-hidden/);
		expect(html.match(/<th[^>]*scope="col"/g)).toHaveLength(3);
		const shown = markupOf(render(ListPatternTable, { props: { hideHead: false } }).body);
		expect(shown).not.toContain('lq-table-head-hidden');
		// The rule that hides it draws nothing but leaves the cells in the table.
		const source = readFileSync(
			join(here, '..', 'components', 'shared', 'LqTable', 'Head.svelte'),
			'utf8'
		);
		const rule =
			source.match(/thead\.lq-table-head-hidden :global\(tr > th\) \{([^}]*)\}/)?.[1] ?? '';
		expect(rule).toContain('clip-path: inset(50%);');
		expect(rule).toContain('height: 0;');
		expect(rule).toContain('padding-block: 0;');
		expect(rule).not.toMatch(/position:|display:/);
	});

	it('puts a labelled search box first and the main action at its end', () => {
		const html = markupOf(render(ListPatternTable, { props: {} }).body);
		const row = html.slice(html.indexOf('lq-search-row'), html.indexOf('lq-table-frame'));
		expect(row).toMatch(/<label class="lq-search-field[^"]*">/);
		expect(row).toMatch(/lq-search-label[^>]*>Search matters</);
		const input = row.match(/<input[^>]*>/)?.[0] ?? '';
		expect(input).toContain('type="search"');
		expect(input).toContain('name="q"');
		expect(input).toContain('placeholder="Search matters"');
		expect(row.indexOf('<input')).toBeLessThan(row.indexOf('data-testid="main-action"'));
		const plain = markupOf(render(ListPatternTable, { props: { withAction: false } }).body);
		expect(plain).toContain('placeholder="Search chats by title or text"');
		expect(plain).not.toContain('lq-search-action');
	});

	it('counts the list in a polite status line, with a total when only some are loaded', () => {
		expect(nounFor(1, 'matter')).toBe('matter');
		expect(nounFor(2, 'person', 'people')).toBe('people');
		expect(countLabel(0, 'matter')).toBe('0 matters');
		expect(countLabel(1, 'matter')).toBe('1 matter');
		expect(countLabel(12, 'knowledge base')).toBe('12 knowledge bases');
		expect(countLabel(3, 'person', 'people')).toBe('3 people');
		expect(countLabel(100, 'matter', undefined, 340)).toBe('100 of 340 matters');
		expect(countLabel(1, 'matter', undefined, 1)).toBe('1 matter');
		const html = markupOf(render(LqListCount, { props: { count: 1, noun: 'matter' } }).body);
		expect(html).toMatch(/<p[^>]*role="status"[^>]*>1 matter<\/p>/);
		expect(html).toContain('aria-atomic="true"');
		expect(
			markupOf(render(LqListCount, { props: { count: 100, noun: 'matter', total: 340 } }).body)
		).toMatch(/>100 of 340 matters<\/p>/);
	});
});

/**
 * The menu between deciding to close and leaving the screen, driven as
 * LqRowMenu drives it: every event first asks `rowMenuAccepts`, every change
 * of the model updates the latch, and what is drawn is `rowMenuShownConfirm`.
 * Seen in review at 768 px: one double-click on the confirming "Delete" sent
 * the DELETE and then fired "Promote to skill", drawn under the pointer when
 * the list came back for a moment.
 */
describe('LqRowMenu: a closing menu takes no second choice', () => {
	function latched(startItems: LqRowMenuItem[]) {
		const items = startItems;
		let model: LqRowMenuModel = rowMenuInit(true, null, items);
		let latch: LqRowMenuLatch = LQ_ROW_MENU_UNLATCHED;
		return {
			send(event: LqRowMenuEvent) {
				if (!rowMenuAccepts(latch, event)) return;
				const result = rowMenuDispatch(model, event, items);
				latch = rowMenuLatch(latch, model, result.model, items);
				model = result.model;
				result.fire?.onSelect();
			},
			setOpen(open: boolean) {
				const next = rowMenuSync(model, open, items);
				latch = rowMenuLatch(latch, model, next, items);
				model = next;
			},
			shown: () => rowMenuShownConfirm(model, latch, items)?.id ?? 'list',
			get model() {
				return model;
			}
		};
	}

	it('a double-click on the confirming entry fires it once and nothing drawn under it', () => {
		const { items, del, fork } = menuItems();
		const menu = latched(items);
		menu.send({ type: 'select', item: items[2], at: 0 });
		// The confirming entry overlaps where the list drew "Fork as my own".
		menu.send({ type: 'confirm', at: 1000, pointer: true });
		expect(del).toHaveBeenCalledTimes(1);
		// Still on screen while it closes: the confirmation, not the list.
		expect(menu.shown()).toBe('delete');
		menu.send({ type: 'select', item: items[0], at: 1080 });
		menu.send({ type: 'confirm', at: 1080, pointer: true });
		expect(fork).not.toHaveBeenCalled();
		expect(del).toHaveBeenCalledTimes(1);
	});

	it('a double-click on an ordinary entry fires it once', () => {
		const { items, fork } = menuItems();
		const menu = latched(items);
		menu.send({ type: 'select', item: items[0], at: 0 });
		menu.send({ type: 'select', item: items[0], at: 80 });
		expect(fork).toHaveBeenCalledTimes(1);
		expect(menu.shown()).toBe('list');
	});

	it('Cancel, Escape or a click outside keep the confirmation drawn as it closes', () => {
		const { items, fork } = menuItems();
		const viaCancel = latched(items);
		viaCancel.send({ type: 'select', item: items[2], at: 0 });
		viaCancel.send({ type: 'cancel' });
		expect(viaCancel.shown()).toBe('delete');
		viaCancel.send({ type: 'select', item: items[0], at: 1100 });
		expect(fork).not.toHaveBeenCalled();

		const viaEscape = latched(items);
		viaEscape.send({ type: 'select', item: items[2], at: 0 });
		viaEscape.setOpen(false);
		expect(viaEscape.shown()).toBe('delete');
		expect(viaEscape.model.state).toEqual(LQ_ROW_MENU_IDLE);
	});

	it('opening the menu again unlatches it: the list, and choices work again', () => {
		const { items, del, fork } = menuItems();
		const menu = latched(items);
		menu.send({ type: 'select', item: items[2], at: 0 });
		menu.send({ type: 'confirm', at: 1000, pointer: false });
		menu.setOpen(true);
		expect(menu.shown()).toBe('list');
		menu.send({ type: 'select', item: items[0], at: 5000 });
		expect(fork).toHaveBeenCalledTimes(1);
		expect(del).toHaveBeenCalledTimes(1);
	});

	it('a press just outside right after arming neither closes the menu nor confirms', () => {
		const armed: LqRowMenuModel = {
			open: true,
			state: { view: 'confirm', itemId: 'delete', armedAt: 1000 }
		};
		expect(rowMenuHoldsOutside(armed, 1000 + LQ_ROW_MENU_CONFIRM_DELAY - 1)).toBe(true);
		expect(rowMenuHoldsOutside(armed, 1000 + LQ_ROW_MENU_CONFIRM_DELAY)).toBe(false);
		expect(rowMenuHoldsOutside({ ...armed, open: false }, 1001)).toBe(false);
		expect(rowMenuHoldsOutside({ open: true, state: LQ_ROW_MENU_IDLE }, 1001)).toBe(false);
	});

	it('only "close" is accepted while closing', () => {
		const closing: LqRowMenuLatch = { closing: true, shown: null };
		expect(rowMenuAccepts(closing, { type: 'close' })).toBe(true);
		expect(rowMenuAccepts(closing, { type: 'cancel' })).toBe(false);
		expect(rowMenuAccepts(closing, { type: 'confirm', at: 0, pointer: false })).toBe(false);
		expect(rowMenuAccepts(LQ_ROW_MENU_UNLATCHED, { type: 'cancel' })).toBe(true);
	});
});

describe('LqRowMenu in a short viewport', () => {
	// Layout cannot run here (no DOM): this guards the rule itself.
	it('caps the menu at the room bits-ui reports, above a floor that still lets it flip, and lets it scroll', () => {
		const source = readFileSync(
			join(dirname(fileURLToPath(import.meta.url)), '../components/shared/LqRowMenu.svelte'),
			'utf8'
		);
		const rule = /:global\(\.lq-row-menu\) \{([^}]*)\}/.exec(source)?.[1] ?? '';
		expect(rule).toMatch(
			/max-height: max\(\s*var\(--bits-dropdown-menu-content-available-height\),\s*min\(10rem, calc\(\(100dvh - 58px\) \/ 2\)\)\s*\);/
		);
		expect(rule).toMatch(/overflow-y: auto;/);
		// The CSS states rowMenuFloor's numbers.
		expect(LQ_ROW_MENU_FLOOR_MAX).toBe(160);
		expect(LQ_ROW_MENU_FLOOR_RESERVE).toBe(58);
	});

	it('never sets the floor above the room on the better side, so the menu stays on screen (W114)', () => {
		const sideOffset = 4;
		const padding = 8;
		for (const viewport of [225, 260, 320, 450, 900]) {
			const floor = rowMenuFloor(viewport);
			for (const trigger of [32, 34]) {
				for (let top = padding; top + trigger <= viewport - padding; top += 0.5) {
					const above = top - sideOffset - padding;
					const below = viewport - (top + trigger) - sideOffset - padding;
					expect(floor).toBeLessThanOrEqual(Math.max(above, below));
				}
			}
		}
		// 400% zoom (360 × 225): the 10rem floor was above both sides' room.
		expect(rowMenuFloor(225)).toBeLessThan(93.5);
		// 200% zoom (720 × 450) and larger keep 10rem, as before.
		expect(rowMenuFloor(450)).toBe(160);
		expect(rowMenuFloor(900)).toBe(160);
	});

	it('brings the focused entry into view, since bits-ui focuses without scrolling (W114)', () => {
		const source = readFileSync(
			join(dirname(fileURLToPath(import.meta.url)), '../components/shared/LqRowMenu.svelte'),
			'utf8'
		);
		expect(source).toMatch(/onfocusin=\{revealFocused\}/);
		expect(source).toMatch(
			/function revealFocused[\s\S]*?entry !== event\.currentTarget[\s\S]*?entry\.scrollIntoView\(\{ block: 'nearest' \}\);/
		);
	});
});

/**
 * Pure logic of the list-pattern primitives (interface redesign S2-3).
 *
 * Kept out of the components so it can be tested without a DOM: the web tests
 * render on the server only (no jsdom, no testing library), so what a
 * component decides is written here, the component only calls it, and what
 * it draws is checked by a server render. Keyboard movement inside the menu
 * and the filter list (arrow keys, Home/End, typeahead, Escape, focus return)
 * is bits-ui's, not ours.
 */
import type { LqFilterOption, LqRowMenuItem } from './types';

// --- Counting words -------------------------------------------------------------

/** The noun for a count: `noun` for exactly one, else `plural` (default noun + "s"). */
export function nounFor(count: number, noun: string, plural = `${noun}s`): string {
	return count === 1 ? noun : plural;
}

/**
 * "1 matter", "12 matters"; with a `total`, "100 of 340 matters" (a page that
 * loads more as it scrolls). The noun follows the number it sits beside.
 */
export function countLabel(
	count: number,
	noun: string,
	plural?: string,
	total?: number
): string {
	if (total !== undefined && total !== count)
		return `${count} of ${total} ${nounFor(total, noun, plural)}`;
	return `${count} ${nounFor(count, noun, plural)}`;
}

// --- LqRowMenu: the confirm step (C29) --------------------------------------

/** The menu shows its entries, or the confirmation for one entry,
 *  armed at `armedAt` (ms, any monotonic clock). */
export type LqRowMenuState =
	| { view: 'list' }
	| { view: 'confirm'; itemId: string; armedAt: number };

/**
 * How long after arming a pointer confirm is ignored, in ms. The confirming
 * entry is drawn where the chosen entry was, so without this a double-click
 * on "Archive" would arm and confirm in one gesture (seen in the review
 * fixture). A keyboard confirm is never held back. A pointer-driven test must
 * wait at least this long between choosing the entry and confirming it.
 */
export const LQ_ROW_MENU_CONFIRM_DELAY = 400;

/**
 * The floor under the row menu's height cap (LqRowMenu's `max-height`), in CSS
 * px. The cap is the room bits-ui reports beside the button, but never less
 * than this floor, so a confirmation taller than a sliver of room overflows
 * there and flips to the other side instead of being squeezed (W037).
 *
 * The floor must never exceed the room on the better side, or the menu
 * overflows both and leaves the screen (W114: at 400% zoom, 360 × 225 CSS px,
 * a 10rem floor put the focused entry above the viewport). The better side
 * always has at least half of what is left of the viewport once the button
 * (at most 34 px), the gap to it (4 px a side) and the collision padding
 * (8 px a side) are taken away, so the floor is 10rem or that half,
 * whichever is smaller. LqRowMenu's CSS states the same numbers.
 */
export const LQ_ROW_MENU_FLOOR_MAX = 160;
export const LQ_ROW_MENU_FLOOR_RESERVE = 34 + 2 * 4 + 2 * 8;

export function rowMenuFloor(viewportHeight: number): number {
	return Math.min(LQ_ROW_MENU_FLOOR_MAX, (viewportHeight - LQ_ROW_MENU_FLOOR_RESERVE) / 2);
}

export type LqRowMenuEvent =
	/** An entry of the list was chosen (click, Enter or Space) at `at` ms. */
	| { type: 'select'; item: LqRowMenuItem; at: number }
	/** The confirming entry was chosen at `at` ms, by a pointer or not. */
	| { type: 'confirm'; at: number; pointer: boolean }
	/** "Cancel" was chosen, at `at` ms by a pointer or not. Without them it is a
	 *  key press: never held back. */
	| { type: 'cancel'; at?: number; pointer?: boolean }
	/** The menu closed by any other way: Escape, a click outside, Tab away. */
	| { type: 'close' };

export interface LqRowMenuStep {
	state: LqRowMenuState;
	/** The entry whose `onSelect` the component calls now, if any. */
	fire: LqRowMenuItem | null;
	/** Whether the menu closes after this step. */
	close: boolean;
}

export const LQ_ROW_MENU_IDLE: LqRowMenuState = { view: 'list' };

/**
 * One step of the menu. A destructive entry only ever fires through the
 * `confirm` event, after a `select` armed it; every way out of the menu
 * disarms it, so a menu opened again is never still armed.
 */
export function rowMenuStep(
	state: LqRowMenuState,
	event: LqRowMenuEvent,
	items: readonly LqRowMenuItem[]
): LqRowMenuStep {
	switch (event.type) {
		case 'select': {
			const item = items.find((candidate) => candidate.id === event.item.id);
			if (!item || item.disabled || state.view !== 'list')
				return { state, fire: null, close: false };
			if (rowMenuRequiresConfirmation(item))
				return {
					state: { view: 'confirm', itemId: item.id, armedAt: event.at },
					fire: null,
					close: false
				};
			return { state: LQ_ROW_MENU_IDLE, fire: item, close: true };
		}
		case 'confirm': {
			if (state.view !== 'confirm') return { state, fire: null, close: false };
			// A pointer too soon after arming: the second click of a double-click.
			// Stay armed and wait for a deliberate choice.
			if (event.pointer && event.at - state.armedAt < LQ_ROW_MENU_CONFIRM_DELAY)
				return { state, fire: null, close: false };
			const item = items.find((candidate) => candidate.id === state.itemId);
			// The entry went away (or was disabled) while armed: fire nothing.
			if (!item || item.disabled || !rowMenuRequiresConfirmation(item))
				return { state: LQ_ROW_MENU_IDLE, fire: null, close: true };
			return { state: LQ_ROW_MENU_IDLE, fire: item, close: true };
		}
		case 'cancel':
			// Cancel is drawn just below the confirming entry, so the second
			// click of a double-click can land on it too: held back the same way,
			// so the confirmation stays shown. A key press cancels at once.
			if (
				event.pointer &&
				event.at !== undefined &&
				state.view === 'confirm' &&
				event.at - state.armedAt < LQ_ROW_MENU_CONFIRM_DELAY
			)
				return { state, fire: null, close: false };
			return { state: LQ_ROW_MENU_IDLE, fire: null, close: true };
		case 'close':
			return { state: LQ_ROW_MENU_IDLE, fire: null, close: true };
	}
}

function rowMenuRequiresConfirmation(item: LqRowMenuItem): boolean {
	return !!(item.confirm || item.destructive);
}

/**
 * Whether bits-ui may close the menu itself when an entry of the list is
 * chosen. Never for a confirming entry: the menu must stay open for its
 * confirmation. (The confirming entry and Cancel never close it themselves
 * either; the component closes the menu when `rowMenuDispatch` says so.)
 */
export function rowMenuClosesOnSelect(item: LqRowMenuItem): boolean {
	return !rowMenuRequiresConfirmation(item);
}

/** Everything LqRowMenu keeps: whether it is open, and what is armed. */
export interface LqRowMenuModel {
	open: boolean;
	state: LqRowMenuState;
}

/**
 * The model a menu starts from. A `confirmId` given by the page counts as
 * armed long ago, so a confirm on it is not held back.
 */
export function rowMenuInit(
	open: boolean,
	confirmId: string | null,
	items: readonly LqRowMenuItem[]
): LqRowMenuModel {
	const state: LqRowMenuState = confirmId
		? { view: 'confirm', itemId: confirmId, armedAt: Number.NEGATIVE_INFINITY }
		: LQ_ROW_MENU_IDLE;
	return rowMenuSync({ open, state }, open, items);
}

/** The id of the armed entry, or null. */
export function rowMenuConfirmId(model: LqRowMenuModel): string | null {
	return model.state.view === 'confirm' ? model.state.itemId : null;
}

/** The armed entry as it is in `items` now, or null. */
export function rowMenuArmed(
	model: LqRowMenuModel,
	items: readonly LqRowMenuItem[]
): LqRowMenuItem | null {
	const id = rowMenuConfirmId(model);
	return id === null ? null : (items.find((item) => item.id === id) ?? null);
}

/**
 * Bring the model in line with the page: `open` as bound now, `items` as
 * passed now. The menu disarms whenever it closes, by any route (including a
 * page setting the bound `open` to false), and whenever the armed entry is
 * no longer among the items or is disabled. Returns the same model when
 * nothing changes.
 */
export function rowMenuSync(
	model: LqRowMenuModel,
	open: boolean,
	items: readonly LqRowMenuItem[]
): LqRowMenuModel {
	let next = model;
	if (model.open !== open) next = { ...model, open };
	// A closed menu is never armed.
	if (!open && next.state.view === 'confirm') next = { open, state: LQ_ROW_MENU_IDLE };
	if (next.state.view === 'confirm') {
		const armed = rowMenuArmed(next, items);
		if (!armed || armed.disabled || !rowMenuRequiresConfirmation(armed))
			next = { ...next, state: LQ_ROW_MENU_IDLE };
	}
	return next;
}

export interface LqRowMenuDispatch {
	model: LqRowMenuModel;
	/** The entry whose `onSelect` to call now, if any. */
	fire: LqRowMenuItem | null;
	/** Whether to call the page's `onAfterConfirm` with `fire` afterwards. */
	afterConfirm: boolean;
	/** Whether the menu has just armed, so focus goes to "Cancel". */
	focusCancel: boolean;
}

/** One event applied to the whole model, as the component does it. */
export function rowMenuDispatch(
	model: LqRowMenuModel,
	event: LqRowMenuEvent,
	items: readonly LqRowMenuItem[]
): LqRowMenuDispatch {
	const step = rowMenuStep(model.state, event, items);
	const focusCancel = model.state.view === 'list' && step.state.view === 'confirm';
	return {
		model: { open: step.close ? false : model.open, state: step.state },
		fire: step.fire,
		afterConfirm: event.type === 'confirm' && step.fire !== null,
		focusCancel
	};
}

/**
 * What the menu does between deciding to close and actually leaving the
 * screen. The model says "closed" at once, but bits-ui takes the content off
 * the screen a moment later. Without a latch, the list view comes back for
 * that moment, under the pointer: the second click of a double-click on the
 * confirming "Delete" then lands on whichever entry is drawn there ("Promote
 * to skill", say) and fires it. So once the menu has fired an entry, or
 * otherwise begun to close, it is latched: it keeps drawing what it showed
 * (the confirmation, or the list) and takes no further choice until it opens
 * again.
 */
export interface LqRowMenuLatch {
	closing: boolean;
	/** The confirmation drawn while closing (a snapshot), or null for the list. */
	shown: LqRowMenuItem | null;
}

export const LQ_ROW_MENU_UNLATCHED: LqRowMenuLatch = { closing: false, shown: null };

/** Whether the menu may act on `event` now: never once it is closing. */
export function rowMenuAccepts(latch: LqRowMenuLatch, event: LqRowMenuEvent): boolean {
	if (!latch.closing) return true;
	return event.type === 'close';
}

/**
 * The latch after `before` became `after` (by a dispatch or by the page's
 * `open`). Closing latches what was on screen; opening again unlatches.
 */
export function rowMenuLatch(
	latch: LqRowMenuLatch,
	before: LqRowMenuModel,
	after: LqRowMenuModel,
	items: readonly LqRowMenuItem[]
): LqRowMenuLatch {
	if (after.open && !before.open) return LQ_ROW_MENU_UNLATCHED;
	if (!after.open && before.open && !latch.closing) {
		return { closing: true, shown: rowMenuArmed(before, items) };
	}
	return latch;
}

/** The entry whose confirmation is drawn, or null to draw the list. */
export function rowMenuShownConfirm(
	model: LqRowMenuModel,
	latch: LqRowMenuLatch,
	items: readonly LqRowMenuItem[]
): LqRowMenuItem | null {
	return latch.closing ? latch.shown : rowMenuArmed(model, items);
}

/**
 * Whether a press outside the menu at `at` ms must not close it: within
 * LQ_ROW_MENU_CONFIRM_DELAY of arming. The confirmation can be smaller than
 * the list it replaces, so the second click of a double-click on "Delete"
 * can land just outside it; that click must neither close the menu (and drop
 * focus to the page) nor confirm.
 */
export function rowMenuHoldsOutside(model: LqRowMenuModel, at: number): boolean {
	return (
		model.open &&
		model.state.view === 'confirm' &&
		at - model.state.armedAt < LQ_ROW_MENU_CONFIRM_DELAY
	);
}

/** The question the confirmation step asks. */
export function rowMenuConfirmTitle(item: LqRowMenuItem, subject: string): string {
	if (item.confirmTitle) return item.confirmTitle;
	return subject ? `${item.label} “${subject}”?` : `${item.label}?`;
}

/** The trigger's accessible name when the page gives none. */
export function rowMenuTriggerLabel(subject: string): string {
	return subject ? `More actions for ${subject}` : 'More actions';
}

// --- LqFilterSelect ----------------------------------------------------------

/** The option a filter shows: the one matching `value`, else the first. */
export function filterSelected(
	options: readonly LqFilterOption[],
	value: string | undefined
): LqFilterOption | undefined {
	return options.find((option) => option.value === value) ?? options[0];
}

/**
 * The value a filter's binding must hold: `value` if it is an option, else the
 * first option's (what the pill shows), else "". The component writes this
 * back to the binding, so a page never filters on a value the control does
 * not show.
 */
export function filterNormalisedValue(
	options: readonly LqFilterOption[],
	value: string | undefined
): string {
	return filterSelected(options, value)?.value ?? '';
}

/**
 * The value LqFilterSelect must write back to its binding (and report through
 * `onValueChange`), or null when the bound value is already an option.
 */
export function filterValueCorrection(
	options: readonly LqFilterOption[],
	value: string | undefined
): string | null {
	const next = filterNormalisedValue(options, value);
	return next === value ? null : next;
}

/**
 * Whether a key pressed on the closed pill may pick an option by type-ahead.
 * bits-ui feeds every key that does not open the list to its type-ahead,
 * so a named key such as "Tab" would match an option starting "Tab…" and
 * change the filter while focus moves on. Only a printed character (one
 * character long) types ahead; named keys never do.
 */
export function filterKeyTypesAhead(key: string): boolean {
	return key.length === 1;
}

/**
 * Whether a choice on a filter pill takes effect. Not while the pill is
 * `busy` (the list it filters is reloading): the pill stays focusable, marked
 * aria-disabled, rather than `disabled`, which would drop the focus of the
 * person who just used it to the page. Not during a named key on the closed
 * pill either (filterKeyTypesAhead). A choice that does not take is put back.
 */
export function filterChoiceTakes(busy: boolean, namedKeyDown: boolean): boolean {
	return !busy && !namedKeyDown;
}

/** Whether a filter pill's list may be open: never while the pill is busy. */
export function filterMayOpen(busy: boolean): boolean {
	return !busy;
}

/** The trigger's accessible name, as on the boards: "Status: Active". */
export function filterTriggerLabel(
	label: string,
	options: readonly LqFilterOption[],
	value: string | undefined
): string {
	const selected = filterSelected(options, value);
	return selected ? `${label}: ${selected.label}` : label;
}

// --- LqPillCell: "+N" (C41) ---------------------------------------------------

/** The space between two pills, in px. The component's CSS reads it too. */
export const LQ_PILL_CELL_GAP = 6;

/**
 * How many pills a one-line cell shows. Pills never wrap: what does not fit
 * folds into a "+N" pill, whose own width is reserved before counting. The
 * first pill always shows (it is ellipsised if even it does not fit), so a
 * cell with pills is never only "+N".
 *
 * @param widths    each pill's width, in order
 * @param available the cell's width
 * @param gap       the space between two pills
 * @param moreWidth the width of the "+N" pill for a given N
 * @param max       an upper bound on the pills shown, if any
 */
export function fitPillCount(
	widths: readonly number[],
	available: number,
	gap: number,
	moreWidth: (hidden: number) => number,
	max?: number
): number {
	const total = widths.length;
	if (total === 0) return 0;
	const cap = max === undefined ? total : Math.max(1, Math.min(total, Math.floor(max)));
	const span = (count: number) =>
		widths.slice(0, count).reduce((sum, width) => sum + width, 0) + gap * Math.max(0, count - 1);
	if (cap === total && span(total) <= available) return total;
	for (let shown = cap === total ? total - 1 : cap; shown > 1; shown -= 1) {
		if (span(shown) + gap + moreWidth(total - shown) <= available) return shown;
	}
	return 1;
}

/**
 * Whether the first pill is cut short: it is the only one shown and does not
 * fit beside the "+N" that follows it (if any).
 */
export function firstPillCut(
	widths: readonly number[],
	available: number,
	gap: number,
	moreWidth: (hidden: number) => number,
	shown: number
): boolean {
	if (shown !== 1 || widths.length === 0) return false;
	const hidden = widths.length - 1;
	return widths[0] + (hidden > 0 ? gap + moreWidth(hidden) : 0) > available;
}

/**
 * What the "+N" card lists: the hidden pills, and before them the first pill
 * if it is cut short, so every label can be read in full somewhere.
 */
export function pillCardLabels(
	labels: readonly string[],
	shown: number,
	cut: boolean
): string[] {
	const hidden = labels.slice(shown);
	return cut && labels.length > 0 ? [labels[0], ...hidden] : hidden;
}

/**
 * The "+N" button's accessible name. It starts with the visible text, then
 * names what is hidden: "+2, 2 more matters: Larkspur, Handbook".
 */
export function pillOverflowLabel(
	hidden: readonly string[],
	noun = '',
	plural?: string
): string {
	const count = hidden.length;
	const what = noun ? `${count} more ${nounFor(count, noun, plural)}` : `${count} more`;
	return `+${count}, ${what}: ${hidden.join(', ')}`;
}

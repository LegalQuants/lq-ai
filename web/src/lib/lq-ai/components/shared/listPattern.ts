/**
 * Pure logic of the list-pattern primitives (interface redesign S2-3).
 *
 * Kept out of the components so it can be tested without a DOM: the web tests
 * render on the server only (no jsdom, no testing library), so what a
 * component decides is written here and what it draws is checked by a server
 * render. Keyboard movement inside the menu and the filter list (arrow keys,
 * Home/End, typeahead, Escape, focus return) is bits-ui's, not ours.
 */
import type { LqFilterOption, LqRowMenuItem } from './types';

// --- LqRowMenu: the confirm step (C29) --------------------------------------

/** The menu shows its entries, or the confirmation for one destructive entry,
 *  armed at `armedAt` (ms, any monotonic clock). */
export type LqRowMenuState =
	| { view: 'list' }
	| { view: 'confirm'; itemId: string; armedAt: number };

/**
 * How long after arming a confirm is ignored, in ms. The confirming entry is
 * drawn where the chosen entry was, so without this a double-click on
 * "Archive" would arm and confirm in one gesture (seen in the review fixture).
 */
export const LQ_ROW_MENU_CONFIRM_DELAY = 400;

export type LqRowMenuEvent =
	/** An entry of the list was chosen (click, Enter or Space) at `at` ms. */
	| { type: 'select'; item: LqRowMenuItem; at: number }
	/** The confirming entry was chosen at `at` ms. */
	| { type: 'confirm'; at: number }
	/** "Cancel" was chosen. */
	| { type: 'cancel' }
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
			if (item.destructive)
				return {
					state: { view: 'confirm', itemId: item.id, armedAt: event.at },
					fire: null,
					close: false
				};
			return { state: LQ_ROW_MENU_IDLE, fire: item, close: true };
		}
		case 'confirm': {
			if (state.view !== 'confirm') return { state, fire: null, close: false };
			// Too soon after arming: the second click of a double-click, or a
			// repeating key. Stay armed and wait for a deliberate choice.
			if (event.at - state.armedAt < LQ_ROW_MENU_CONFIRM_DELAY)
				return { state, fire: null, close: false };
			const item = items.find((candidate) => candidate.id === state.itemId);
			// The entry went away (or was disabled) while armed: fire nothing.
			if (!item || item.disabled) return { state: LQ_ROW_MENU_IDLE, fire: null, close: true };
			return { state: LQ_ROW_MENU_IDLE, fire: item, close: true };
		}
		case 'cancel':
		case 'close':
			return { state: LQ_ROW_MENU_IDLE, fire: null, close: true };
	}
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

/** What "+N" says to a screen reader and in its title: the hidden labels. */
export function pillOverflowLabel(hidden: readonly string[], noun = ''): string {
	const count = hidden.length;
	const what = noun ? `${count} more ${noun}` : `${count} more`;
	return `${what}: ${hidden.join(', ')}`;
}

// --- LqListCount ---------------------------------------------------------------

/** "1 matter", "12 matters", "0 knowledge bases". */
export function countLabel(count: number, singular: string, plural = `${singular}s`): string {
	return `${count} ${count === 1 ? singular : plural}`;
}

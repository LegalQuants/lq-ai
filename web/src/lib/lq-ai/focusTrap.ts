/**
 * Keyboard rules for a modal dialog that is not a bits-ui Dialog: focus stays
 * inside it, and Escape closes it wherever focus is. The component lists the
 * dialog's focusable elements in document order and asks `modalKeyAction`
 * what a key press should do; the decision is pure so it can be unit-tested
 * without a DOM (`web/` has none in its test run).
 */

/** What can take focus inside the dialog, before disabled and hidden ones are dropped. */
export const MODAL_FOCUSABLE =
	'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';

export interface ModalKeyAction<T> {
	/** Close the dialog (Escape). */
	close: boolean;
	/** Move focus here and cancel the browser's own move, or null to let it run. */
	focus: T | null;
}

/**
 * Tab past the last element goes to the first, Shift+Tab before the first goes
 * to the last, and a Tab with focus outside the dialog comes back into it.
 * Any other Tab moves within the dialog as the browser would (null).
 */
export function modalKeyAction<T>(
	key: string,
	shift: boolean,
	focusables: readonly T[],
	current: T | null
): ModalKeyAction<T> {
	if (key === 'Escape') return { close: true, focus: null };
	if (key !== 'Tab' || focusables.length === 0) return { close: false, focus: null };
	const first = focusables[0];
	const last = focusables[focusables.length - 1];
	const at = current === null ? -1 : focusables.indexOf(current);
	if (at === -1) return { close: false, focus: shift ? last : first };
	if (shift && at === 0) return { close: false, focus: last };
	if (!shift && at === focusables.length - 1) return { close: false, focus: first };
	return { close: false, focus: null };
}

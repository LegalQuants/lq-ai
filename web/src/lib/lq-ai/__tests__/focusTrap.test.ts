/**
 * modalKeyAction — focus stays in a modal dialog and Escape closes it
 * wherever focus is (W099, the account-deletion dialog). The elements are
 * stand-ins: the rule only compares identities and positions.
 */
import { describe, expect, it } from 'vitest';
import { modalKeyAction } from '../focusTrap';

const email = { name: 'email' };
const cancel = { name: 'Cancel' };
const confirm = { name: 'Confirm deletion' };
const outside = { name: 'Change password' };

describe('modalKeyAction', () => {
	it('Shift+Tab from the first element wraps to the last, not the page behind', () => {
		expect(modalKeyAction('Tab', true, [email, cancel], email)).toEqual({
			close: false,
			focus: cancel
		});
	});

	it('Tab from the last element wraps to the first', () => {
		expect(modalKeyAction('Tab', false, [email, cancel, confirm], confirm)).toEqual({
			close: false,
			focus: email
		});
	});

	it('leaves a Tab between two elements inside the dialog to the browser', () => {
		expect(modalKeyAction('Tab', false, [email, cancel, confirm], email).focus).toBeNull();
		expect(modalKeyAction('Tab', true, [email, cancel, confirm], confirm).focus).toBeNull();
	});

	it('brings a Tab from outside the dialog back into it', () => {
		expect(modalKeyAction('Tab', false, [email, cancel], outside).focus).toBe(email);
		expect(modalKeyAction('Tab', true, [email, cancel], outside).focus).toBe(cancel);
		expect(modalKeyAction('Tab', false, [email, cancel], null).focus).toBe(email);
	});

	it('Escape closes after reverse tabbing, and from outside the dialog too', () => {
		// The retest's sequence: Shift+Tab from the email field, then Escape.
		const afterShiftTab = modalKeyAction('Tab', true, [email, cancel], email).focus;
		expect(afterShiftTab).toBe(cancel);
		expect(modalKeyAction('Escape', false, [email, cancel], afterShiftTab).close).toBe(true);
		expect(modalKeyAction('Escape', false, [email, cancel], outside).close).toBe(true);
	});

	it('ignores other keys', () => {
		expect(modalKeyAction('Enter', false, [email, cancel], email)).toEqual({
			close: false,
			focus: null
		});
	});
});

/**
 * The form that turns MFA off takes an authenticator code or a recovery code.
 * It used to cut every code to six characters, so a recovery code never worked.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { mfaDisableRequest } from '../auth/mfaDisableRequest';

describe('what the form sends', () => {
	it.each(['123456', '144f-7380-6a1f'])('sends %s whole, without spaces around it', (code) => {
		expect(mfaDisableRequest('pw', code)).toEqual({ password: 'pw', code });
		expect(mfaDisableRequest('pw', ` ${code}\t`)).toEqual({ password: 'pw', code });
	});

	it('sends the password exactly as typed', () => {
		expect(mfaDisableRequest(' pw ', '123456')?.password).toBe(' pw ');
	});

	it('sends nothing while a field is empty', () => {
		expect(mfaDisableRequest('', '123456')).toBeNull();
		expect(mfaDisableRequest('pw', '')).toBeNull();
		expect(mfaDisableRequest('pw', '   ')).toBeNull();
	});
});

describe('the code fields', () => {
	// Neither can be reached in a server render; a Cypress case drives the form.
	const panel = readFileSync(
		resolve(dirname(fileURLToPath(import.meta.url)), '../components/MfaEnrollmentPanel.svelte'),
		'utf8'
	);
	const field = (id: string): string =>
		panel.match(new RegExp(`<input\\s+id="${id}"[\\s\\S]*?/>`))?.[0] ?? '';

	it('leaves room for a recovery code when turning MFA off, and says one works', () => {
		expect(field('dis-code')).toContain('maxlength="64"');
		// A digits-only phone keypad cannot type a recovery code.
		expect(field('dis-code')).not.toContain('inputmode');
		expect(field('dis-code')).toContain('aria-describedby="dis-code-help"');
		expect(panel).toMatch(/id="dis-code-help"[^>]*>\s*Enter the 6-digit code[^<]*recovery codes\./);
	});

	it('uses one rule for the button and the Enter key', () => {
		expect(panel).toContain('disabled={!mfaDisableRequest(disabling.password, disabling.code)}');
		expect(panel).toContain('const request = mfaDisableRequest(password, code);');
	});

	it('still takes only a 6-digit code when setting MFA up', () => {
		expect(field('mfa-code')).toContain('maxlength="6"');
		expect(field('mfa-code')).toContain('inputmode="numeric"');
		expect(panel).toContain('disabled={verifying.code.length !== 6}');
	});
});

/**
 * The second sign-in step for accounts with MFA on: `/auth/login` answers 423
 * with a challenge token, which `/auth/mfa/verify` redeems with a code.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { login, mfaVerify } from '../api/auth';
import { MfaRequiredError } from '../api/client';
import { mfaFailure } from '../auth/mfaFailure';
import { auth, clearSession } from '../auth/store';

const realFetch = global.fetch;

function respond(status: number, body: unknown) {
	const spy = vi.fn(
		async () =>
			new Response(JSON.stringify(body), {
				status,
				headers: { 'content-type': 'application/json' }
			})
	);
	global.fetch = spy as unknown as typeof fetch;
	return spy;
}

const user = { id: 'u1', email: 'a@example.test', must_change_password: true };
const signedIn = {
	access_token: 'access',
	refresh_token: 'refresh',
	token_type: 'Bearer',
	expires_in: 900,
	user
};

async function verifyFailure(status: number, body: unknown) {
	respond(status, body);
	return mfaFailure(await mfaVerify('challenge', '000000').catch((e: unknown) => e));
}

beforeEach(() => clearSession());
afterEach(() => {
	global.fetch = realFetch;
});

describe('MFA sign-in', () => {
	it('turns a 423 into the challenge token and stores no session', async () => {
		respond(423, { mfa_token: 'challenge', methods: ['totp', 'recovery_code'] });
		const error = await login({ email: user.email, password: 'pw' }).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(MfaRequiredError);
		expect((error as MfaRequiredError).mfaToken).toBe('challenge');
		expect(get(auth).access_token).toBeNull();
	});

	it('redeems the token with the code and stores the session', async () => {
		const spy = respond(200, signedIn);
		const res = await mfaVerify('challenge', '123456');
		const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toMatch(/\/auth\/mfa\/verify$/);
		expect(init.method).toBe('POST');
		expect(JSON.parse(init.body as string)).toEqual({ mfa_token: 'challenge', code: '123456' });
		expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
		expect(res.user.must_change_password).toBe(true);
		expect(get(auth)).toMatchObject({ access_token: 'access', refresh_token: 'refresh', user });
	});

	it('lets a wrong code be retried', async () => {
		expect(await verifyFailure(401, { detail: 'Invalid MFA code' })).toEqual({
			message: 'Invalid code. Try again.',
			restart: false
		});
		expect(get(auth).access_token).toBeNull();
	});

	it('returns to the password step when the challenge has expired', async () => {
		expect(await verifyFailure(401, { detail: 'Invalid MFA challenge' })).toMatchObject({
			restart: true
		});
	});

	it('keeps the step through a server error', async () => {
		expect(await verifyFailure(503, { detail: 'Try again later' })).toEqual({
			message: 'Try again later',
			restart: false
		});
	});
});

describe('the sign-in page', () => {
	// The step cannot be reached in a server render; the Cypress cases drive it.
	const page = readFileSync(
		resolve(dirname(fileURLToPath(import.meta.url)), '../../../routes/lq-ai/login/+page.svelte'),
		'utf8'
	);

	it('asks for a code on the challenge and verifies it', () => {
		expect(page).toContain('e instanceof MfaRequiredError');
		expect(page).toContain('authApi.mfaVerify(mfaToken, code.trim())');
		expect(page).toContain('autocomplete="one-time-code"');
		expect(page).toContain('mfaToken ? submitCode : submit');
	});

	it('takes the same route onward after either step, forced password change included', () => {
		expect(page.match(/finishSignIn\(res\.user\)/g)).toHaveLength(2);
		expect(page).toMatch(/must_change_password\) \{\s*goto\('\/lq-ai\/change-password'\)/);
	});

	it('never stores the challenge token', () => {
		expect(page).not.toMatch(/(localStorage|sessionStorage|searchParams)[^\n]*mfaToken/);
	});
});

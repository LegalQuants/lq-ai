/**
 * A mistyped password on "Change your password", or a mistyped password or
 * code when turning MFA off, must not sign the person out. The server answers
 * it with a 400. A 401 on these two calls means the session is dead, as it
 * does everywhere else, and ends it. The store only touches `localStorage` in
 * a browser, so this file stands one up before the modules load.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => {
	const data = new Map<string, string>();
	const localStorage = {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => {
			data.set(key, String(value));
		},
		removeItem: (key: string) => {
			data.delete(key);
		},
		clear: () => data.clear()
	};
	Object.assign(globalThis, { window: { localStorage }, localStorage });
	return localStorage;
});

import { changePassword, mfaDisable } from '../api/auth';
import { LQ_AI_API_BASE_URL } from '../api/client';
import { clearSession, getAccessToken, setSession } from '../auth/store';

const STORAGE_KEY = 'lq_ai_auth';
const realFetch = global.fetch;

function json(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

/**
 * The two endpoints as the API answers them: 401 without the live token, 400
 * for a wrong password, 204 for the right one. Refuses every refresh. Records
 * each call with the token it carried.
 */
function serve(liveToken: string | null): string[] {
	const calls: string[] = [];
	global.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
		const path = String(url).replace(LQ_AI_API_BASE_URL, '');
		const bearer = (init?.headers as Record<string, string> | undefined)?.Authorization;
		calls.push(`${path} ${bearer ?? 'no token'}`);
		if (path === '/auth/refresh') return json(401, { detail: 'Invalid refresh token' });
		if (!liveToken || bearer !== `Bearer ${liveToken}`) {
			return json(401, { detail: 'Could not validate credentials' });
		}
		const sent = JSON.parse(String(init?.body)) as Record<string, string>;
		return (sent.current_password ?? sent.password) === 'right'
			? new Response(null, { status: 204 })
			: json(400, { detail: 'That is wrong' });
	}) as typeof fetch;
	return calls;
}

describe.each([
	{
		form: 'Change your password',
		path: '/auth/change-password',
		send: (password: string) =>
			changePassword({ current_password: password, new_password: 'a-new-password' })
	},
	{
		form: 'turning MFA off',
		path: '/auth/mfa/disable',
		send: (password: string) => mfaDisable(password, '123456')
	}
])('$form', ({ path, send }) => {
	beforeEach(() => {
		clearSession();
		storage.clear();
		setSession({ access_token: 'a0', refresh_token: 'r0', expires_in: 900 });
	});

	afterEach(() => {
		global.fetch = realFetch;
	});

	it('keeps the session after a wrong password, so the right one then works', async () => {
		const before = storage.getItem(STORAGE_KEY);
		const calls = serve('a0');

		await expect(send('wrong')).rejects.toMatchObject({ status: 400, message: 'That is wrong' });

		expect(getAccessToken()).toBe('a0');
		expect(before).not.toBeNull();
		expect(storage.getItem(STORAGE_KEY)).toBe(before);

		await send('right');

		// Each attempt goes out once, with the token, and nothing is refreshed.
		expect(calls).toEqual([`${path} Bearer a0`, `${path} Bearer a0`]);
	});

	it('still ends a session the server no longer accepts', async () => {
		const calls = serve(null);

		await expect(send('right')).rejects.toMatchObject({ status: 401 });

		expect(calls).toEqual([`${path} Bearer a0`, '/auth/refresh no token']);
		expect(getAccessToken()).toBeNull();
		expect(storage.getItem(STORAGE_KEY)).toBeNull();
	});
});

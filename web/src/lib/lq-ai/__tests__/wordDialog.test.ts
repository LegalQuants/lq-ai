import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LQ_AI_API_BASE_URL } from '../api/client';
import { changePassword, login, mfaVerify } from '../api/auth';
import { clearSession, getAccessToken, setSession } from '../auth/store';
import { connectWord } from '../auth/wordDialog';
import { validWordMount } from '../auth/wordWindow';
import type { User } from '../types';

const storage = vi.hoisted(() => {
	const localStorage = {
		getItem: vi.fn(() => 'browser-session'),
		setItem: vi.fn(),
		removeItem: vi.fn()
	};
	Object.assign(globalThis, {
		window: { localStorage, location: new URL('https://word.example/lq-ai/login?word=1') },
		localStorage
	});
	return localStorage;
});

const url = new URL('https://word.example/lq-ai/login?word=1');
const state = 's'.repeat(43);
const code = 'c'.repeat(43);
const binding = {
	type: 'word',
	callback: url.origin + url.pathname,
	code_challenge: 'x'.repeat(43),
	code_challenge_method: 'S256',
	state,
	api: LQ_AI_API_BASE_URL
};
const user = { id: 'alice', email: 'alice@example.com', must_change_password: false } as User;
const session = { user, access_token: 'app-only', refresh_token: 'refresh-only', expires_in: 600 };
const request = vi.fn<Parameters<typeof fetch>, ReturnType<typeof fetch>>();
const sent = vi.fn();
let lifetime: AbortController;

function open(overrides = {}, origin = url.origin) {
	return connectWord(url, lifetime.signal, async () => ({
		onReady: async () => ({}),
		EventType: { DialogParentMessageReceived: 'parent' },
		context: {
			ui: {
				addHandlerAsync(_name, handler, ready) {
					ready({ status: 'succeeded' });
					handler({ origin, message: JSON.stringify({ ...binding, ...overrides }) });
				},
				messageParent: sent
			}
		}
	}));
}

beforeEach(() => {
	lifetime = new AbortController();
	vi.clearAllMocks();
	vi.stubGlobal('fetch', request);
});

afterEach(() => {
	clearSession();
	lifetime.abort();
	vi.unstubAllGlobals();
});

it('uses the main password change and MFA APIs with no storage or credential messages', async () => {
	const dialog = await open();
	expect(getAccessToken()).toBeNull();
	expect(storage.getItem).not.toHaveBeenCalled();
	request
		.mockResolvedValueOnce(
			Response.json({ ...session, user: { ...user, must_change_password: true } })
		)
		.mockResolvedValueOnce(new Response(null, { status: 204 }))
		.mockResolvedValueOnce(Response.json({ mfa_token: 'challenge' }, { status: 423 }))
		.mockResolvedValueOnce(Response.json(session))
		.mockResolvedValueOnce(Response.json({ state, code, access_token: 'never-forward' }));
	await login({ email: user.email, password: 'temporary' });
	await changePassword({ current_password: 'temporary', new_password: 'new password' });
	await expect(dialog.authorize(user.id)).rejects.toThrow();
	await expect(login({ email: user.email, password: 'new password' })).rejects.toMatchObject({
		mfaToken: 'challenge'
	});
	await mfaVerify('challenge', '123456');
	await dialog.authorize(user.id);
	expect(sent.mock.calls).toEqual([
		[JSON.stringify({ type: 'ready' }), { targetOrigin: url.origin }],
		[JSON.stringify({ type: 'authorized', state, code }), { targetOrigin: url.origin }]
	]);
	expect(request.mock.calls[4][0]).toBe(LQ_AI_API_BASE_URL + '/word-addin/auth/authorize');
	expect(JSON.parse(String(request.mock.calls[4][1]?.body))).toEqual({
		account: user.id,
		state,
		callback: binding.callback,
		code_challenge: binding.code_challenge,
		code_challenge_method: 'S256'
	});
	for (const [, options] of request.mock.calls) {
		expect(options).toMatchObject({ credentials: 'omit', redirect: 'error', cache: 'no-store' });
	}
	await expect(dialog.authorize(user.id)).rejects.toThrow();
	expect(storage.setItem).not.toHaveBeenCalled();
	expect(storage.removeItem).not.toHaveBeenCalled();
});

it('denial never issues a code', async () => {
	const dialog = await open();
	setSession(session);
	dialog.deny();
	await expect(dialog.authorize(user.id)).rejects.toThrow();
	expect(JSON.parse(sent.mock.calls[1][0])).toEqual({ type: 'denied' });
	expect(request).not.toHaveBeenCalled();
});

it.each(['state', 'account', 'interrupted'])(
	'discards a response after %s changes',
	async (failure) => {
		const dialog = await open();
		setSession(session);
		request.mockImplementationOnce(async () => {
			if (failure === 'account') setSession({ ...session, user: { ...user, id: 'bob' } });
			if (failure === 'interrupted') lifetime.abort();
			return Response.json({ state: failure === 'state' ? 'wrong' : state, code });
		});
		await expect(dialog.authorize(user.id)).rejects.toThrow();
		expect(sent).toHaveBeenCalledOnce();
	}
);

it('checks the exact origin, callback, public API mount and challenge method', async () => {
	await expect(open({}, 'https://elsewhere.example')).rejects.toThrow();
	for (const invalid of [
		{ callback: url.origin + '/redirect' },
		{ api: '/other' },
		{ code_challenge_method: 'plain' },
		{ state: '' }
	]) {
		await expect(open(invalid)).rejects.toThrow();
	}
	for (const path of ['//elsewhere.test/v1', 'https://elsewhere.test/api/v1', '/lq/../v1']) {
		expect(validWordMount(path)).toBe(false);
	}
	expect(request).not.toHaveBeenCalled();
});

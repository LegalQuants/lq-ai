/**
 * Signing out, in this tab and in the others. The store only touches
 * `localStorage` in a browser, so this file stands one up. Each `tab()` loads
 * the modules afresh over that one storage, and a write reaches the other tabs
 * as a `storage` event, as it does in a browser.
 *
 * The button and the layout are not run here: Cypress does that, and it is not
 * part of a pull request's checks. Source checks hold their wiring in place.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { User } from '../types';

type StorageListener = (event: { key: string; newValue: string | null }) => void;
type PageShowListener = (event: { persisted: boolean }) => void;

const browser = vi.hoisted(() => {
	const data = new Map<string, string>();
	/** Who is listening, and which tab is running: its own writes do not reach it. */
	const state = {
		listeners: new Map<StorageListener, number>(),
		pageShow: new Map<PageShowListener, number>(),
		current: 0
	};
	const listenersFor = (type: string) =>
		(type === 'storage' ? state.listeners : state.pageShow) as Map<unknown, number>;
	function write(key: string, newValue: string | null) {
		if ((data.get(key) ?? null) === newValue) return;
		if (newValue === null) data.delete(key);
		else data.set(key, newValue);
		const from = state.current;
		for (const [listener, owner] of [...state.listeners]) {
			if (owner === from) continue;
			state.current = owner;
			listener({ key, newValue });
			state.current = from;
		}
	}
	const localStorage = {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => write(key, String(value)),
		removeItem: (key: string) => write(key, null),
		clear: () => data.clear()
	};
	const window = {
		localStorage,
		addEventListener: (type: string, listener: unknown) =>
			listenersFor(type).set(listener, state.current),
		removeEventListener: (type: string, listener: unknown) => listenersFor(type).delete(listener)
	};
	Object.assign(globalThis, { window, localStorage });
	return { localStorage, state };
});

const SESSION_KEY = 'lq_ai_auth';

function user(id: string): User {
	return {
		id,
		email: `${id}@lq.ai`,
		is_admin: false,
		mfa_enabled: false,
		must_change_password: false,
		created_at: '2025-01-01T00:00:00Z'
	};
}

let tabs = 0;

async function tab() {
	const id = ++tabs;
	browser.state.current = id;
	vi.resetModules();
	const store = await import('../auth/store');
	const api = await import('../api/auth');
	const reload = vi.fn();
	const stop = store.onSignedOutElsewhere(reload);
	/** The browser shows this page again, `persisted` when it had been frozen. */
	const show = (persisted: boolean) => {
		browser.state.current = id;
		for (const [listener, owner] of browser.state.pageShow) {
			if (owner === id) listener({ persisted });
		}
	};
	return { store, api, reload, stop, show, focus: () => (browser.state.current = id) };
}

function signIn(t: Awaited<ReturnType<typeof tab>>, token: string, who = user('u1')) {
	t.focus();
	t.store.setSession({
		access_token: token,
		refresh_token: `r-${token}`,
		expires_in: 900,
		user: who
	});
}

describe('signing out', () => {
	const fetchMock = vi.fn();

	beforeEach(() => {
		browser.localStorage.clear();
		browser.state.listeners.clear();
		browser.state.pageShow.clear();
		fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', fetchMock);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it('isolates Office login and activity while ordinary browser tabs sign in and out', async () => {
		const first = await tab();
		const credentials = { email: 'test@example.com', password: 'fixture' };
		const session = { user: user('u1'), access_token: 'web', refresh_token: 'web-r', expires_in: 900 };
		fetchMock.mockResolvedValueOnce(Response.json(session));
		await first.api.login(credentials);
		const sibling = await tab();
		expect(sibling.store.getAccessToken()).toBe('web');
		const stored = browser.localStorage.getItem(SESSION_KEY);
		const activity = browser.localStorage.getItem('lq_ai_last_activity:u1');
		expect(activity).toBeTruthy();

		vi.stubGlobal('window', {
			...window,
			location: new URL('https://example.test/lq-ai/login?word=1')
		});
		const office = await tab();
		expect(office.store.getAccessToken()).toBeNull();
		fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
		await expect(office.api.login(credentials)).rejects.toMatchObject({ status: 401 });
		fetchMock.mockResolvedValueOnce(Response.json({ ...session, access_token: 'dialog' }));
		await office.api.login(credentials);
		office.store.shareActivity(Date.now() + 60000);
		expect(office.store.readSharedActivity(Date.now())).toBeNull();
		expect(browser.localStorage.getItem('lq_ai_last_activity:u1')).toBe(activity);
		expect(browser.localStorage.getItem(SESSION_KEY)).toBe(stored);
		first.focus();
		fetchMock.mockRejectedValueOnce(new TypeError('offline'));
		expect(await first.api.logout()).toBe(false);
		expect(sibling.reload).toHaveBeenCalledOnce();
		expect(sibling.store.getAccessToken()).toBeNull();
		expect(office.reload).not.toHaveBeenCalled();
		expect(office.store.getAccessToken()).toBe('dialog');
		expect(browser.localStorage.getItem(SESSION_KEY)).toBeNull();
	});

	it('ends the sessions on the server and clears this browser', async () => {
		const t = await tab();
		signIn(t, 'a1');
		expect(await t.api.logout()).toBe(true);

		expect(fetchMock).toHaveBeenCalledOnce();
		const [url, init] = fetchMock.mock.calls[0];
		expect(String(url)).toMatch(/\/api\/v1\/auth\/logout$/);
		expect(init.method).toBe('POST');
		expect(init.headers.Authorization).toBe('Bearer a1');
		expect(t.store.getAccessToken()).toBeNull();
		expect(browser.localStorage.getItem(SESSION_KEY)).toBeNull();
	});

	it('clears this browser when the server cannot be reached, and says so', async () => {
		const t = await tab();
		signIn(t, 'a1');
		fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
		expect(await t.api.logout()).toBe(false);
		expect(browser.localStorage.getItem(SESSION_KEY)).toBeNull();
	});

	it.each([
		['the sign-out request', () => new Promise<Response>(() => undefined)],
		[
			'the refresh it needs first',
			(url: string) =>
				url.endsWith('/auth/logout')
					? Promise.resolve(new Response(null, { status: 401 }))
					: new Promise<Response>(() => undefined)
		]
	])('stops waiting for a server that does not answer %s', async (_, answer) => {
		vi.useFakeTimers();
		const t = await tab();
		signIn(t, 'a1');
		fetchMock.mockImplementation(answer);

		const done = t.api.logout();
		await vi.advanceTimersByTimeAsync(t.api.LOGOUT_WAIT_MS - 1);
		expect(browser.localStorage.getItem(SESSION_KEY)).not.toBeNull();
		await vi.advanceTimersByTimeAsync(1);
		expect(await done).toBe(false);
		expect(browser.localStorage.getItem(SESSION_KEY)).toBeNull();
	});

	it('signs out the other open tabs, and not itself twice', async () => {
		const first = await tab();
		signIn(first, 'a1');
		const second = await tab();
		expect(second.store.getAccessToken()).toBe('a1');

		first.focus();
		await first.api.logout();
		expect(second.reload).toHaveBeenCalledOnce();
		expect(second.store.getAccessToken()).toBeNull();
		expect(first.reload).not.toHaveBeenCalled();
	});

	it('ends a session the other tab renewed while the first was signing out', async () => {
		const first = await tab();
		signIn(first, 'a1');
		const second = await tab();
		first.focus();
		first.store.clearSession();
		second.focus();
		second.store.setSession({ access_token: 'a2', refresh_token: 'r2', expires_in: 900 });
		first.focus();
		first.store.announceSignOut();

		expect(second.reload).toHaveBeenCalledOnce();
		expect(second.store.getAccessToken()).toBeNull();
		expect(browser.localStorage.getItem(SESSION_KEY)).toBeNull();
	});

	it('leaves the session of whoever signed in since', async () => {
		const first = await tab();
		signIn(first, 'a1');
		const second = await tab();
		first.focus();
		first.store.clearSession();
		signIn(first, 'b1', user('u2'));
		first.store.announceSignOut(); // the second tab hears of it only now

		expect(second.reload).toHaveBeenCalledOnce();
		expect(browser.localStorage.getItem(SESSION_KEY)).toContain('b1');
	});

	it.each(['u1', 'u2'])('ignores an old notice delivered after %s signed in here', async (id) => {
		vi.useFakeTimers();
		const first = await tab();
		signIn(first, 'a1');
		const second = await tab();
		const [receive] = [...browser.state.listeners.keys()].slice(-1);
		browser.state.listeners.delete(receive);

		first.focus();
		await first.api.logout();
		const key = 'lq_ai_signed_out_at';
		const newValue = browser.localStorage.getItem(key);
		expect(newValue).toBeTruthy();
		signIn(second, 'b1', user(id));
		receive({ key, newValue });

		expect(second.reload).not.toHaveBeenCalled();
		expect(second.store.getAccessToken()).toBe('b1');
		expect(browser.localStorage.getItem(SESSION_KEY)).toContain('b1');
	});

	it('leaves a new sign-in alone when the earlier sign-out times out', async () => {
		vi.useFakeTimers();
		const first = await tab();
		signIn(first, 'a1');
		const second = await tab();
		fetchMock.mockReturnValue(new Promise<Response>(() => undefined));
		first.focus();
		const done = first.api.logout();
		signIn(second, 'b1', user('u2'));
		first.focus();
		await vi.advanceTimersByTimeAsync(first.api.LOGOUT_WAIT_MS);

		expect(await done).toBe(false);
		expect(first.store.getAccessToken()).toBeNull();
		expect(second.reload).not.toHaveBeenCalled();
		expect(second.store.getAccessToken()).toBe('b1');
		expect(browser.localStorage.getItem(SESSION_KEY)).toContain('b1');
	});

	it('signs out a different login already present when the button was pressed', async () => {
		const first = await tab();
		signIn(first, 'a1');
		const second = await tab();
		signIn(second, 'b1', user('u2'));
		first.focus();
		await first.api.logout();

		expect(second.reload).toHaveBeenCalledOnce();
		expect(second.store.getAccessToken()).toBeNull();
		expect(browser.localStorage.getItem(SESSION_KEY)).toBeNull();
	});

	it('does not sign out other tabs when a session is only cleared', async () => {
		const first = await tab();
		signIn(first, 'a1');
		const second = await tab();
		first.focus();
		first.store.clearSession(); // as after a refused refresh
		expect(second.reload).not.toHaveBeenCalled();
		expect(second.store.getAccessToken()).toBe('a1');
	});

	it('moves a tab that has lost its session and is still showing the page', async () => {
		const first = await tab();
		signIn(first, 'a1');
		const second = await tab();
		second.store.clearSession(); // its refresh was refused while the first was signing out
		first.focus();
		await first.api.logout();
		expect(second.reload).toHaveBeenCalledOnce();
	});

	it('does not move a tab that stopped listening', async () => {
		const first = await tab();
		signIn(first, 'a1');
		const second = await tab();
		second.stop();
		first.focus();
		await first.api.logout();
		second.show(true);
		expect(second.reload).not.toHaveBeenCalled();
	});

	describe('a frozen page the Back button brings back', () => {
		it('loads afresh when its own session has ended', async () => {
			const t = await tab();
			signIn(t, 'a1');
			await t.api.logout();
			t.show(true);
			expect(t.reload).toHaveBeenCalledOnce();
		});

		it.each([
			['nobody is signed in now', null],
			['someone else is signed in now', user('u2')]
		])('loads afresh when it still holds a session but %s', async (_, now) => {
			const frozen = await tab();
			signIn(frozen, 'a1');
			browser.state.listeners.clear(); // a frozen page hears no storage event
			const other = await tab();
			await other.api.logout();
			if (now) signIn(other, 'b1', now);
			frozen.show(true);
			expect(frozen.reload).toHaveBeenCalledOnce();
		});

		it('is left alone while the same person is signed in, and on an ordinary load', async () => {
			const t = await tab();
			t.show(false);
			signIn(t, 'a1');
			t.show(true);
			expect(t.reload).not.toHaveBeenCalled();
		});
	});
});

describe('where signing out is wired in', () => {
	const routes = resolve(dirname(fileURLToPath(import.meta.url)), '../../../routes/lq-ai');
	const read = (path: string) => readFileSync(resolve(routes, path), 'utf8');

	it('the button signs out, then loads sign-in afresh', () => {
		const page = read('settings/account/+page.svelte');
		expect(page).toMatch(/data-testid="lq-ai-sign-out"\s+on:click=\{signOut\}/);
		expect(page).toMatch(
			/const confirmed = await authApi\.logout\(\);[^}]*window\.location\.assign\(\s*confirmed \? '\/lq-ai\/login' : '\/lq-ai\/login\?reason=sign-out-unconfirmed'/
		);
		const login = read('login/+page.svelte');
		expect(login).toContain("!wordWindow && reason === 'sign-out-unconfirmed'");
		expect(login).toMatch(/\{#if signOutUnconfirmed\}[^]*?data-testid="lq-ai-sign-out-unconfirmed"/);
	});

	it('the layout leaves the page when the person signs out in another tab', () => {
		expect(read('+layout.svelte')).toMatch(
			/onMount\(\(\) =>\s*onSignedOutElsewhere\(\(\) => \{\s*if \(pathname !== '\/lq-ai\/login'\) window\.location\.assign\('\/lq-ai'\);/
		);
	});
});

/**
 * Idle sign-out, with the real auth store and API client. The backend here
 * keeps the server's rules: an access token lasts 15 minutes, and a refresh is
 * refused once 30 minutes have passed since the last one. The store only
 * touches `localStorage` in a browser, so this file stands one up. Each `tab()`
 * loads the modules afresh over that one storage, as separate tabs do.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { User } from '../types';

const storage = vi.hoisted(() => {
	const data = new Map<string, string>();
	const localStorage = {
		get length() {
			return data.size;
		},
		key: (i: number) => [...data.keys()][i] ?? null,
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

const SESSION_KEY = 'lq_ai_auth';
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const ACCESS_TTL_S = 900;
const SERVER_IDLE_MS = 30 * MINUTE;

function person(id: string): User {
	return {
		id,
		email: `${id}@lq.ai`,
		is_admin: false,
		mfa_enabled: false,
		must_change_password: false,
		created_at: '2025-01-01T00:00:00Z'
	};
}

const user = person('u1');

function json(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

/** The server's session rules. `calls` lists each path it was asked for. */
function backend() {
	const calls: string[] = [];
	const accessUntil = new Map<string, number>();
	const refreshedAt = new Map<string, number>();
	let issued = 0;
	function issue() {
		const n = ++issued;
		accessUntil.set(`a${n}`, Date.now() + ACCESS_TTL_S * SECOND);
		refreshedAt.set(`r${n}`, Date.now());
		return { access_token: `a${n}`, refresh_token: `r${n}`, expires_in: ACCESS_TTL_S };
	}
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
			const path = String(url).replace(/^.*\/api\/v1/, '');
			calls.push(path);
			if (path === '/auth/refresh') {
				const { refresh_token } = JSON.parse(String(init?.body)) as { refresh_token: string };
				const at = refreshedAt.get(refresh_token);
				if (at === undefined || Date.now() - at > SERVER_IDLE_MS) {
					return json(401, { detail: 'Invalid refresh token' });
				}
				refreshedAt.delete(refresh_token);
				return json(200, issue());
			}
			const bearer = (init?.headers as Record<string, string>).Authorization ?? '';
			const until = accessUntil.get(bearer.replace('Bearer ', '')) ?? 0;
			return Date.now() < until ? json(200, []) : json(401, { detail: 'expired' });
		})
	);
	/** As when the person signs out on another device. */
	const revokeAll = () => {
		accessUntil.clear();
		refreshedAt.clear();
	};
	return { calls, issue, revokeAll };
}

/** The tabs opened so far, closed after each test. */
let opened: { close: () => void }[] = [];

/** Open a tab: fresh modules over the shared storage. The layout calls `start` on mount. */
async function tab() {
	vi.resetModules();
	const store = await import('../auth/store');
	const { apiRequest } = await import('../api/client');
	const activity = await import('../stores/sessionActivity');
	const toSignIn = vi.fn();
	const polls: ReturnType<typeof setInterval>[] = [];
	const it = {
		store,
		activity,
		toSignIn,
		start: () => activity.startTracker(toSignIn),
		/** A page that asks for updates every 5 seconds, as the receipts drawer does. */
		poll: () => {
			polls.push(setInterval(() => void apiRequest('/receipts').catch(() => {}), 5 * SECOND));
		},
		close: () => {
			activity.stopTracker();
			polls.forEach(clearInterval);
		}
	};
	opened.push(it);
	return it;
}

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('idle sign-out', () => {
	let server: ReturnType<typeof backend>;

	beforeEach(() => {
		vi.useFakeTimers();
		storage.clear();
		server = backend();
	});

	afterEach(() => {
		opened.forEach((t) => t.close());
		opened = [];
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	/** A tab where someone has just signed in. */
	async function signedInTab() {
		const t = await tab();
		t.start();
		t.activity.noteActivity(); // typing the password
		t.store.setSession({ ...server.issue(), user });
		return t;
	}

	it('ends the session of a page that keeps polling', async () => {
		const t = await signedInTab();
		t.poll();

		await wait(29 * MINUTE);
		expect(t.store.getAccessToken()).not.toBeNull();
		// The polling renewed the session, so the server would still accept it.
		expect(server.calls).toContain('/auth/refresh');

		await wait(1 * MINUTE + 30 * SECOND);
		expect(t.toSignIn).toHaveBeenCalledOnce();
		expect(t.store.getAccessToken()).toBeNull();
		expect(storage.getItem(SESSION_KEY)).toBeNull();

		// Nothing brings it back: not the poll, and not a click on the sign-in page.
		t.activity.noteActivity();
		await wait(10 * MINUTE);
		expect(storage.getItem(SESSION_KEY)).toBeNull();
	});

	it('ends the session of a quiet page, without signing out other devices', async () => {
		const t = await signedInTab();
		await wait(30 * MINUTE + 30 * SECOND);
		expect(t.toSignIn).toHaveBeenCalledOnce();
		expect(storage.getItem(SESSION_KEY)).toBeNull();
		expect(server.calls).not.toContain('/auth/logout');
	});

	it('keeps the session while another tab is in use', async () => {
		const left = await signedInTab();
		left.poll();
		const used = await tab();
		used.start();

		for (let minute = 0; minute < 60; minute += 5) {
			used.activity.noteActivity();
			await wait(5 * MINUTE);
		}
		expect(left.toSignIn).not.toHaveBeenCalled();
		expect(used.store.getAccessToken()).not.toBeNull();
		expect(storage.getItem(SESSION_KEY)).not.toBeNull();
	});

	it('signs out every tab when all of them are idle', async () => {
		const first = await signedInTab();
		first.poll();
		await wait(10 * SECOND); // so that the two tabs check at different moments
		const second = await tab();
		second.start();
		second.poll();

		await wait(31 * MINUTE);
		expect(first.toSignIn).toHaveBeenCalledOnce();
		expect(second.toSignIn).toHaveBeenCalledOnce();
		expect(first.store.getAccessToken()).toBeNull();
		expect(second.store.getAccessToken()).toBeNull();
		expect(storage.getItem(SESSION_KEY)).toBeNull();
	});

	it('signs out a second tab although someone is typing on the first one', async () => {
		const first = await signedInTab();
		await wait(10 * SECOND); // so that the two tabs check at different moments
		const second = await tab();
		second.start();
		await wait(5 * MINUTE);
		vi.setSystemTime(Date.now() + 2 * 60 * MINUTE); // asleep

		first.activity.noteActivity(); // ends the session here
		expect(first.toSignIn).toHaveBeenCalledOnce();
		await wait(2 * SECOND);
		first.activity.noteActivity(); // on the sign-in page
		await wait(MINUTE);
		expect(second.toSignIn).toHaveBeenCalledOnce();
		expect(second.store.getAccessToken()).toBeNull();
	});

	it('signs out a second tab, and not the next person, who is using the first', async () => {
		const first = await signedInTab();
		await wait(10 * SECOND);
		const second = await tab();
		second.start();
		await wait(5 * MINUTE);
		vi.setSystemTime(Date.now() + 2 * 60 * MINUTE);

		first.activity.noteActivity();
		await wait(2 * SECOND);
		first.store.setSession({ ...server.issue(), user: person('u2') });
		await wait(2 * SECOND);
		first.activity.noteActivity();
		await wait(MINUTE);
		expect(second.toSignIn).toHaveBeenCalledOnce();
		expect(second.store.getAccessToken()).toBeNull();
		expect(first.store.getCurrentUser()?.id).toBe('u2');
		expect(storage.getItem(SESSION_KEY)).toContain('"u2"');
	});

	it('keeps the next person’s original deadline through an automatic idle reload', async () => {
		const first = await signedInTab();
		vi.stubGlobal('window', {
			localStorage: storage,
			location: new URL('https://example.test/lq-ai/login')
		});
		const next = await tab();
		next.start();
		await wait(10 * MINUTE);
		next.activity.noteActivity(); // submitting the other person's login
		expect(first.store.readSharedActivity(Date.now())).toBe(Date.now() - 10 * MINUTE);
		next.store.setSession({ ...server.issue(), user: person('u2') });
		const signedInAt = Date.now();

		await wait(20 * MINUTE);
		expect(first.toSignIn).toHaveBeenCalledOnce();
		first.close();
		vi.stubGlobal('window', {
			localStorage: storage,
			location: new URL('https://example.test/lq-ai/login?reason=idle-timeout')
		});
		const reloaded = await tab();
		reloaded.start();
		expect(next.store.readSharedActivity(Date.now())).toBe(signedInAt);
		expect(reloaded.store.getAccessToken()).toBeNull();
		expect(storage.getItem(SESSION_KEY)).toContain('"u2"');
		await wait(10 * MINUTE);
		expect(next.toSignIn).toHaveBeenCalledOnce();
		expect(storage.getItem(SESSION_KEY)).toBeNull();
	});

	it('keeps activity shared between two tabs when someone else signs in', async () => {
		const other = await tab();
		const first = await signedInTab();
		const sibling = await tab();
		sibling.start();

		await wait(29 * MINUTE);
		first.activity.noteActivity();
		await wait(30 * SECOND);
		other.store.setSession({ ...server.issue(), user: person('u2') });
		await wait(30 * SECOND);
		expect(sibling.toSignIn).not.toHaveBeenCalled();
		expect(sibling.store.getCurrentUser()?.id).toBe('u1');
		expect(storage.getItem(SESSION_KEY)).toContain('"u2"');
	});

	it('leaves the stored session alone when a tab idles on the sign-in page', async () => {
		const onSignIn = await tab();
		onSignIn.start();
		const used = await signedInTab();
		for (let minute = 0; minute < 60; minute += 5) {
			used.activity.noteActivity();
			await wait(5 * MINUTE);
		}
		expect(storage.getItem(SESSION_KEY)).not.toBeNull();
		expect(used.toSignIn).not.toHaveBeenCalled();
	});

	it('takes a tab to sign-in although its session was already refused', async () => {
		const t = await signedInTab();
		t.poll();
		server.revokeAll();
		await wait(MINUTE);
		expect(t.store.getAccessToken()).toBeNull();
		await wait(30 * MINUTE);
		expect(t.toSignIn).toHaveBeenCalledOnce();
	});

	it('keeps the session while another tab is in use and a third waits on sign-in', async () => {
		const onSignIn = await tab();
		onSignIn.start();
		const left = await signedInTab();
		const used = await tab();
		used.start();
		for (let minute = 0; minute < 60; minute += 5) {
			used.activity.noteActivity();
			await wait(2 * SECOND);
			onSignIn.activity.noteActivity(); // typing there must not hide the activity above
			await wait(5 * MINUTE);
		}
		expect(left.toSignIn).not.toHaveBeenCalled();
		expect(storage.getItem(SESSION_KEY)).not.toBeNull();
	});

	it('counts signing in as activity, even on a page with no timer', async () => {
		const before = await signedInTab();
		before.close();
		await wait(45 * MINUTE);
		const addin = await tab(); // the Word add-in's sign-in window
		addin.store.setSession({ ...server.issue(), user });

		const app = await tab();
		app.start();
		expect(app.toSignIn).not.toHaveBeenCalled();
		expect(app.store.getAccessToken()).not.toBeNull();
	});

	it('does not end the session that follows an idle sign-out', async () => {
		const t = await signedInTab();
		await wait(45 * MINUTE);
		expect(t.toSignIn).toHaveBeenCalledOnce();

		t.activity.noteActivity(); // typing the password again
		t.store.setSession({ ...server.issue(), user });
		await wait(5 * MINUTE);
		t.activity.noteActivity();
		await wait(20 * MINUTE);
		expect(t.toSignIn).toHaveBeenCalledOnce();
		expect(t.store.getAccessToken()).not.toBeNull();
	});

	it('ends the session on the first click after the computer slept', async () => {
		const t = await signedInTab();
		await wait(5 * MINUTE);
		vi.setSystemTime(Date.now() + 2 * 60 * MINUTE); // no timer runs during sleep

		t.activity.noteActivity();
		expect(t.toSignIn).toHaveBeenCalledOnce();
		expect(storage.getItem(SESSION_KEY)).toBeNull();
		expect(server.calls.filter((path) => path === '/auth/refresh')).toHaveLength(0);
	});

	it('ends a session that went idle after its tab was closed', async () => {
		const closed = await signedInTab();
		closed.close();
		await wait(31 * MINUTE);

		const reopened = await tab();
		expect(reopened.store.getAccessToken()).not.toBeNull();
		reopened.start();
		expect(reopened.toSignIn).toHaveBeenCalledOnce();
		expect(storage.getItem(SESSION_KEY)).toBeNull();
	});

	it('counts opening a page as activity', async () => {
		await signedInTab();
		await wait(20 * MINUTE);
		const second = await tab();
		second.start();
		await wait(15 * MINUTE);

		const third = await tab();
		third.start();
		expect(third.toSignIn).not.toHaveBeenCalled();
		expect(third.store.getAccessToken()).not.toBeNull();
	});

	it('warns at 25 minutes, but not on a sign-in page with no session', async () => {
		const warning = (t: Awaited<ReturnType<typeof tab>>) => {
			let shown = false;
			t.activity.sessionActivity.subscribe((s) => (shown = s.showWarning))();
			return shown;
		};
		const signedOut = await tab();
		signedOut.start();
		await wait(26 * MINUTE);
		expect(warning(signedOut)).toBe(false);

		const t = await signedInTab();
		await wait(24 * MINUTE);
		expect(warning(t)).toBe(false);
		await wait(2 * MINUTE);
		expect(warning(t)).toBe(true);
	});

	it('drops expired activity left by closed tabs on the next sign-in', async () => {
		const first = await signedInTab();
		first.close();
		await wait(31 * MINUTE);
		const other = await tab();
		other.store.setSession({ ...server.issue(), user: person('u2') });
		expect(first.store.readSharedActivity(Date.now())).toBeNull();
		expect(other.store.readSharedActivity(Date.now())).toBe(Date.now());
	});

	it('ignores a shared time from the future', async () => {
		const t = await signedInTab();
		t.store.shareActivity(Date.now() + 24 * 60 * MINUTE);
		await wait(31 * MINUTE);
		expect(t.toSignIn).toHaveBeenCalledOnce();
	});
});

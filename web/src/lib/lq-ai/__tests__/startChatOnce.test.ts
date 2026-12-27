/**
 * The shared start of a chat from a page that is not the chat screen (Home and the matter page):
 * one start per key for as long as its request runs, whichever page instance asked, and nothing
 * stashed or opened once the page that asked has been left.
 */
import { get } from 'svelte/store';
import { describe, expect, it, vi } from 'vitest';
import { auth, clearSession, setSession } from '../auth/store';
import { runningStarts, startChatOnce } from '../chat/startChat';
import type { Chat } from '../types';

function chat(id: string): Chat {
	return { id, title: id, created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z' } as Chat;
}

function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

describe('startChatOnce', () => {
	it('does not carry a pending draft into the next sign-in', async () => {
		const original = get(auth);
		const created = deferred<Chat>();
		const stash = vi.fn(() => true);
		const open = vi.fn();
		try {
			setSession({ access_token: 'first', expires_in: 600 });
			const pending = startChatOnce('pending-account', {
				create: () => created.promise, stash, open, current: () => true
			});
			clearSession();
			setSession({ access_token: 'next', expires_in: 600 });
			created.resolve(chat('shared'));
			expect((await pending).kind).toBe('left');
			expect(stash).not.toHaveBeenCalled();
			expect(open).not.toHaveBeenCalled();
		} finally {
			auth.set(original);
		}
	});

	it('creates, leaves the text, then opens', async () => {
		const order: string[] = [];
		const out = await startChatOnce('t-order', {
			create: async () => (order.push('create'), chat('c1')),
			stash: (id) => (order.push(`stash ${id}`), true),
			open: () => void order.push('open'),
			current: () => true
		});
		expect(out).toEqual({ kind: 'opened', chat: chat('c1') });
		expect(order).toEqual(['create', 'stash c1', 'open']);
	});

	it('neither stashes nor opens once the page that asked has been left', async () => {
		const created = deferred<Chat>();
		let mounted = true;
		const stash = vi.fn(() => true);
		const open = vi.fn();
		const pending = startChatOnce('t-left', {
			create: () => created.promise,
			stash,
			open,
			current: () => mounted
		});
		mounted = false;
		created.resolve(chat('c1'));
		expect(await pending).toEqual({ kind: 'left', chat: chat('c1') });
		expect(stash).not.toHaveBeenCalled();
		expect(open).not.toHaveBeenCalled();
	});

	it('refuses a second start with the same key from another page instance while the first runs', async () => {
		const created = deferred<Chat>();
		const create = vi.fn(() => created.promise);
		const first = startChatOnce('t-busy', { create, stash: () => true, open: () => undefined, current: () => false });
		// The page was left and a new instance of it asks again.
		const second = await startChatOnce('t-busy', {
			create,
			stash: () => true,
			open: () => undefined,
			current: () => true
		});
		expect(second).toEqual({ kind: 'busy' });
		expect(get(runningStarts).has('t-busy')).toBe(true);
		created.resolve(chat('c1'));
		await first;
		expect(create).toHaveBeenCalledTimes(1);
		expect(get(runningStarts).has('t-busy')).toBe(false);
		// Once it has finished, the key is free again.
		const again = await startChatOnce('t-busy', {
			create: async () => chat('c2'),
			stash: () => true,
			open: () => undefined,
			current: () => true
		});
		expect(again.kind).toBe('opened');
	});

	it('does not let one key block another', async () => {
		const created = deferred<Chat>();
		const first = startChatOnce('matter:a', {
			create: () => created.promise,
			stash: () => true,
			open: () => undefined,
			current: () => true
		});
		const home = await startChatOnce('home-test', {
			create: async () => chat('h'),
			stash: () => true,
			open: () => undefined,
			current: () => true
		});
		expect(home.kind).toBe('opened');
		created.resolve(chat('m'));
		await first;
	});

	it('reports a refused stash without opening, and a failed create, and frees the key after each', async () => {
		const open = vi.fn();
		expect(
			await startChatOnce('t-fail', { create: async () => chat('c1'), stash: () => false, open, current: () => true })
		).toEqual({ kind: 'stranded', chat: chat('c1') });
		expect(open).not.toHaveBeenCalled();
		const error = new Error('down');
		expect(
			await startChatOnce('t-fail', {
				create: () => Promise.reject(error),
				stash: () => true,
				open,
				current: () => true
			})
		).toEqual({ kind: 'failed', error });
		expect(get(runningStarts).has('t-fail')).toBe(false);
	});
});

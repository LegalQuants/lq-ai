/**
 * P2.3 review fixes, tested through pure helpers: the All chats list loader (stuck "loading
 * older", superseded responses, failures that keep the rows), the prefill bound to one chat,
 * single activation and the order of create → leave text → open, read-only wording, the new-chat
 * target, the count's noun, the sandbox's name and the Updated window's edge.
 */
import { describe, expect, it, vi } from 'vitest';

import type { Chat, PaginatedChats } from '../types';
import {
	SANDBOX_DISPLAY_NAME,
	chatCountNoun,
	createChatListLoader,
	matterIndex,
	matterOptions,
	newChatMatterFor,
	type FetchChatPage
} from '../chat/chatsList';
import {
	COMPOSER_PREFILL_KEY,
	PREFILL_MAX_AGE_MS,
	stashComposerPrefill,
	takeComposerPrefill
} from '../chat/composerPrefill';
import { startChatOnce, singleFlight } from '../chat/startChat';
import { matterActionFailure } from '../matters/mattersList';
import { updatedWithin } from '../lists/updated';

const chat = (id: string): Chat => ({
	id,
	title: id,
	owner_id: 'u',
	project_id: null,
	created_at: '2026-12-01T00:00:00Z',
	updated_at: '2026-12-01T00:00:00Z'
});
const page = (ids: string[], next: string | null = null): PaginatedChats => ({
	items: ids.map(chat),
	next_cursor: next
});

function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

describe('the All chats list loader', () => {
	it('does not stay "loading older" when a new load supersedes a slow Load older', async () => {
		const slow = deferred<PaginatedChats>();
		const fetchPage: FetchChatPage = vi.fn(async (status, _m, cursor) => {
			if (cursor) return slow.promise;
			return status === 'active' ? page(['a1'], 'c1') : page(['x1']);
		});
		const list = createChatListLoader(fetchPage, { firstPages: 1 });
		await list.load('active', null);
		const more = list.loadMore();
		expect(list.current().loadingMore).toBe(true);
		await list.load('archived', null); // Status away...
		expect(list.current().loadingMore).toBe(false);
		slow.resolve(page(['a2']));
		expect(await more).toBeNull();
		await list.load('active', null); // ...and back.
		const s = list.current();
		expect(s.loadingMore).toBe(false);
		expect(s.items.map((c) => c.id)).toEqual(['a1']);
		expect(s.nextCursor).toBe('c1');
		// Load older works again.
		(fetchPage as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => page(['a2']));
		expect((await list.loadMore())?.map((c) => c.id)).toEqual(['a2']);
	});

	it('drops a superseded response and keeps the latest', async () => {
		const first = deferred<PaginatedChats>();
		const fetchPage: FetchChatPage = async (status) =>
			status === 'active' ? first.promise : page(['x1']);
		const list = createChatListLoader(fetchPage, { firstPages: 1 });
		const a = list.load('active', null);
		expect(await list.load('archived', null)).toBe('loaded');
		first.resolve(page(['a1']));
		expect(await a).toBe('superseded');
		expect(list.current().items.map((c) => c.id)).toEqual(['x1']);
		expect(list.current().status).toBe('archived');
	});

	it('on a failed load keeps the rows and what they were loaded for, so the page can put Status back', async () => {
		const fetchPage: FetchChatPage = async (status) => {
			if (status === 'archived') throw new Error('down');
			return page(['a1']);
		};
		const list = createChatListLoader(fetchPage, { firstPages: 1 });
		await list.load('active', 'm1');
		expect(await list.load('archived', null)).toBe('failed');
		const s = list.current();
		expect(s.items.map((c) => c.id)).toEqual(['a1']);
		expect(s.status).toBe('active');
		expect(s.matter).toBe('m1');
		expect(s.error).toBe("Couldn't load archived chats: down");
		expect(s.loading).toBe(false);
	});

	it('marks a failed Load older for Retry, and a new load clears it', async () => {
		let failMore = true;
		const fetchPage: FetchChatPage = async (_s, _m, cursor) => {
			if (cursor && failMore) throw new Error('slow');
			return cursor ? page(['a2']) : page(['a1'], 'c1');
		};
		const list = createChatListLoader(fetchPage, { firstPages: 1 });
		await list.load('active', null);
		expect(await list.loadMore()).toBeNull();
		expect(list.current().moreFailed).toBe(true);
		expect(list.current().loadingMore).toBe(false);
		failMore = false;
		await list.load('active', null);
		expect(list.current().moreFailed).toBe(false);
		expect(list.current().error).toBeNull();
	});
});

describe('the prefill bound to one chat', () => {
	function memory() {
		const data = new Map<string, string>();
		return {
			getItem: (k: string) => data.get(k) ?? null,
			setItem: (k: string, v: string) => void data.set(k, v),
			removeItem: (k: string) => void data.delete(k),
			data
		};
	}

	it('is taken by the chat it was left for, once', () => {
		const s = memory();
		expect(stashComposerPrefill('c1', 'Summarise this', 'owner', s, 1000)).toBe(true);
		expect(takeComposerPrefill('c1', 'owner', s, 2000)).toBe('Summarise this');
		expect(takeComposerPrefill('c1', 'owner', s, 2000)).toBeNull();
	});

	it('is never applied to another chat, and is discarded when another chat opens', () => {
		const s = memory();
		stashComposerPrefill('c1', 'Privileged text', 'owner', s, 1000);
		expect(takeComposerPrefill('c1', 'another-user', s, 2000)).toBeNull();
		expect(takeComposerPrefill('c1', 'owner', s, 2000)).toBeNull();
		stashComposerPrefill('c1', 'Privileged text', 'owner', s, 1000);
		expect(takeComposerPrefill('other', 'owner', s, 2000)).toBeNull();
		expect(s.data.has(COMPOSER_PREFILL_KEY)).toBe(false);
		expect(takeComposerPrefill('c1', 'owner', s, 2000)).toBeNull();
	});

	it('discards an old entry and one in the old plain-text format', () => {
		const s = memory();
		stashComposerPrefill('c1', 'Late', 'owner', s, 0);
		expect(takeComposerPrefill('c1', 'owner', s, PREFILL_MAX_AGE_MS + 1)).toBeNull();
		s.setItem(COMPOSER_PREFILL_KEY, 'plain text from an older page');
		expect(takeComposerPrefill('c1', 'owner', s, 0)).toBeNull();
		expect(s.data.has(COMPOSER_PREFILL_KEY)).toBe(false);
	});
});

describe('starting a chat from another page', () => {
	it('runs once while a start is in flight (a double click makes one chat)', async () => {
		const gate = deferred<void>();
		const fn = vi.fn(() => gate.promise);
		const start = singleFlight(fn);
		const first = start();
		expect(await start()).toBe(false);
		gate.resolve();
		expect(await first).toBe(true);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(await start()).toBe(true);
	});

	it('creates the chat, then leaves its text under its id, then opens it', async () => {
		const order: string[] = [];
		const result = await startChatOnce('saved-prompts', { current: () => true,
			create: async () => (order.push('create'), chat('new')),
			stash: (id) => (order.push(`stash:${id}`), true),
			open: async (c) => void order.push(`open:${c.id}`)
		});
		expect(order).toEqual(['create', 'stash:new', 'open:new']);
		expect(result).toEqual({ kind: 'opened', chat: chat('new') });
	});

	it('does not open the chat when its text cannot be left, and leaves nothing when create fails', async () => {
		const open = vi.fn();
		expect(
			await startChatOnce('saved-prompts', { current: () => true, create: async () => chat('n'), stash: () => false, open })
		).toEqual({ kind: 'stranded', chat: chat('n') });
		expect(open).not.toHaveBeenCalled();
		const stash = vi.fn(() => true);
		await expect(
			startChatOnce('saved-prompts', { current: () => true, create: () => Promise.reject(new Error('404')), stash, open })
		).resolves.toMatchObject({ kind: 'failed', error: new Error('404') });
		expect(stash).not.toHaveBeenCalled();
	});
});

describe('a refusal to a read-only member', () => {
	it('says read-only access, not "not found", when the matter says the caller can only read', () => {
		const notFound = Object.assign(new Error('Not found'), { status: 404 });
		expect(matterActionFailure(notFound, 'start', 'read')).toBe(
			'You have read-only access to this matter, so you cannot start a chat in it.'
		);
		expect(matterActionFailure({ status: 403 }, 'edit', 'read')).toBe(
			'You have read-only access to this matter, so you cannot edit its details.'
		);
		expect(matterActionFailure(notFound, 'archive', 'read')).toContain('cannot archive it');
	});

	it('keeps the api’s message for anyone else', () => {
		const lead = Object.assign(new Error('requires lead access'), { status: 403 });
		expect(matterActionFailure(lead, 'edit', 'write')).toBe(
			"Couldn't save the details: requires lead access"
		);
		expect(matterActionFailure(new Error('boom'), 'start', 'read')).toBe(
			"Couldn't start the chat: boom"
		);
	});
});

describe('All chats: the new-chat target, the count and the sandbox', () => {
	const known = matterIndex([
		{ id: 'm1', name: 'Kestrel', privileged: false, archived_at: null } as never,
		{ id: 'old', name: 'Old', privileged: false, archived_at: '2026-01-01' } as never,
		{ id: 'sbx', name: '__sandbox__', privileged: false, is_sandbox: true } as never
	]);

	it('starts a chat in the matter shown only when it is one of the caller’s and not archived', () => {
		expect(newChatMatterFor('m1', known)).toBe('m1');
		expect(newChatMatterFor('old', known)).toBeNull();
		expect(newChatMatterFor('refused', known)).toBeNull();
		expect(newChatMatterFor(null, known)).toBeNull();
	});

	it('counts loaded chats as loaded while older ones are not', () => {
		expect(chatCountNoun('active', true)).toBe('chat');
		expect(chatCountNoun('active', false)).toBe('loaded chat');
		expect(chatCountNoun('archived', false)).toBe('loaded archived chat');
	});

	it('shows the sandbox by its display name, never its slug', () => {
		expect(known.get('sbx')?.name).toBe(SANDBOX_DISPLAY_NAME);
		expect(matterOptions(known).map((o) => o.label)).not.toContain('__sandbox__');
	});
});

describe('the Updated window’s edge', () => {
	it('keeps a row exactly at the edge and drops one just past it', () => {
		const now = Date.parse('2026-12-04T12:00:00Z');
		const day = 24 * 60 * 60 * 1000;
		expect(updatedWithin(new Date(now - 7 * day).toISOString(), '7d', now)).toBe(true);
		expect(updatedWithin(new Date(now - 7 * day - 1).toISOString(), '7d', now)).toBe(false);
	});
});

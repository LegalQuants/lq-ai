/**
 * Saved prompts' "Use in chat" (savedPrompts/useInChat.ts), run against fake steps: one create
 * per activation, even across leaving and coming back; the text left for the new chat before it
 * opens, never after; nothing stashed or opened once the page is gone; a refused stash keeps the
 * chat for the retry; a failed create says why and gives focus back. Plus the render of the busy
 * row and of the message (one role="alert" at a time, a link to a stranded chat).
 */
import { describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { render } from 'svelte/server';

import SavedPromptTable from '../components/SavedPromptTable.svelte';
import SavedPromptsAlerts from '../components/SavedPromptsAlerts.svelte';
import { runningStarts } from '../chat/startChat';
import {
	SAVED_PROMPTS_START_KEY,
	USE_STASH_FAILURE,
	createUseInChat,
	useInChatBusy,
	useInChatFailure
} from '../savedPrompts/useInChat';
import type { Chat, SavedPrompt } from '../types';

function sp(overrides: Partial<SavedPrompt> = {}): SavedPrompt {
	return {
		id: 'sp1',
		user_id: 'u1',
		name: 'Summarise for the GC',
		prompt_text: 'Summarise this for the General Counsel.',
		tags: [],
		created_at: '2026-10-01T00:00:00Z',
		updated_at: '2026-10-02T00:00:00Z',
		...overrides
	};
}

const chat = (id: string) => ({ id, project_id: null }) as unknown as Chat;

function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

/** A page's controller with fake steps that record what happened, in order. */
function page(opts: { open?: (chat: Chat) => Promise<void>; create?: () => Promise<Chat>; stash?: (chatId: string) => boolean } = {}) {
	const log: string[] = [];
	const create = vi.fn(opts.create ?? (async () => chat('c1')));
	const focusButton = vi.fn();
	const use = createUseInChat({
		steps: (text) => ({
			create: async () => {
				log.push('create');
				return create();
			},
			stash: (chatId) => {
				log.push(`stash ${chatId} ${text}`);
				return opts.stash ? opts.stash(chatId) : true;
			},
			open: (c) => {
				log.push(`open ${c.id}`);
				return opts.open?.(c);
			}
		}),
		focusButton
	});
	return { use, log, create, focusButton };
}

describe('"Use in chat": one start, in order', () => {
	it('creates the chat, leaves the prompt for it, then opens it', async () => {
		const { use, log } = page();
		await use.activate(sp());
		expect(log).toEqual([
			'create',
			'stash c1 Summarise this for the General Counsel.',
			'open c1'
		]);
		expect(get(use.state)).toEqual({ pendingId: null, error: null, stranded: null });
	});

	it('a second activation while the first is pending makes no second chat', async () => {
		const d = deferred<Chat>();
		const { use, create, log } = page({ create: () => d.promise });
		const first = use.activate(sp());
		expect(get(use.state).pendingId).toBe('sp1');
		await use.activate(sp());
		await use.activate(sp({ id: 'sp2' }));
		// The second press changed nothing: still the first prompt's start.
		expect(get(use.state).pendingId).toBe('sp1');
		d.resolve(chat('c1'));
		await first;
		expect(create).toHaveBeenCalledTimes(1);
		expect(log.filter((l) => l.startsWith('open'))).toEqual(['open c1']);
	});

	it('leaving mid-create neither stashes nor opens; coming back cannot start a second chat', async () => {
		const d = deferred<Chat>();
		const left = page({ create: () => d.promise });
		const first = left.use.activate(sp());
		left.use.destroy();
		// The page is visited again while the first create still runs.
		const back = page();
		expect(useInChatBusy(get(back.use.state), get(runningStarts))).toBe(true);
		await back.use.activate(sp());
		expect(back.create).not.toHaveBeenCalled();
		d.resolve(chat('c1'));
		await first;
		expect(left.log).toEqual(['create']);
		expect(useInChatBusy(get(back.use.state), get(runningStarts))).toBe(false);
	});

	it('uses its own key, so Home or a matter starting a chat does not block it', () => {
		expect(SAVED_PROMPTS_START_KEY).toBe('saved-prompts');
		expect(useInChatBusy({ pendingId: null }, new Set(['home', 'matter:m1']))).toBe(false);
		expect(useInChatBusy({ pendingId: null }, new Set([SAVED_PROMPTS_START_KEY]))).toBe(true);
		expect(useInChatBusy({ pendingId: 'sp1' }, new Set())).toBe(true);
	});
});

describe('"Use in chat": when it cannot finish', () => {
	it('a refused stash does not open; it says so, links the chat, gives focus back, and the retry reuses it', async () => {
		let allow = false;
		const { use, log, create, focusButton } = page({
			create: async () => chat('c7'),
			stash: () => allow
		});
		await use.activate(sp());
		expect(log).toEqual(['create', 'stash c7 Summarise this for the General Counsel.']);
		expect(get(use.state)).toEqual({
			pendingId: null,
			error: USE_STASH_FAILURE,
			stranded: { promptId: 'sp1', chat: chat('c7') }
		});
		expect(focusButton).toHaveBeenCalledWith('sp1');

		allow = true;
		await use.activate(sp());
		expect(create).toHaveBeenCalledTimes(1);
		expect(log.slice(2)).toEqual(['stash c7 Summarise this for the General Counsel.', 'open c7']);
		expect(get(use.state).stranded).toBeNull();
	});

	it('only a retry of the same prompt reuses the stranded chat', async () => {
		let n = 0;
		const { use, create } = page({ create: async () => chat(`c${++n}`), stash: () => n > 1 });
		await use.activate(sp());
		await use.activate(sp({ id: 'sp2' }));
		expect(create).toHaveBeenCalledTimes(2);
	});

	it('retries a failed navigation using the chat already created', async () => {
		const open = vi.fn(async (_chat: Chat) => {}).mockRejectedValueOnce(new Error('Navigation failed'));
		const { use, create, focusButton } = page({ open });
		await use.activate(sp());
		expect(get(use.state)).toMatchObject({
			pendingId: null,
			stranded: { promptId: 'sp1', chat: chat('c1') }
		});
		expect(get(use.state).error).toContain('could not be opened');
		expect(focusButton).toHaveBeenCalledWith('sp1');
		await use.activate(sp());
		expect(create).toHaveBeenCalledTimes(1);
		expect(open).toHaveBeenCalledTimes(2);
		expect(open).toHaveBeenLastCalledWith(chat('c1'));
		expect(get(use.state)).toEqual({ pendingId: null, error: null, stranded: null });
	});

	it('a failed create says why, leaves nothing behind and gives focus back to that button', async () => {
		const { use, log, focusButton } = page({
			create: async () => Promise.reject(new Error('Gateway down'))
		});
		await use.activate(sp({ id: 'sp3' }));
		expect(log).toEqual(['create']);
		expect(get(use.state)).toEqual({
			pendingId: null,
			error: "Couldn't start a chat: Gateway down",
			stranded: null
		});
		expect(focusButton).toHaveBeenCalledWith('sp3');
		expect(useInChatFailure('?')).toBe("Couldn't start a chat: unknown error");
	});
});

describe('what the page draws', () => {
	const base = {
		prompts: [sp({ id: 'a', name: 'First' }), sp({ id: 'b', name: 'Second' })],
		menuItemsFor: () => [],
		onUseInChat: () => undefined
	};

	it('marks the pending row busy, keeps every button named, and makes them all unavailable', () => {
		const html = render(SavedPromptTable, {
			props: { ...base, useBusyId: 'b', useLocked: true }
		}).body;
		expect(html.match(/data-testid="lq-ai-saved-prompt-opening"/g)).toHaveLength(1);
		const rowB = html.slice(html.indexOf('data-testid="lq-ai-saved-prompt-b"'));
		expect(rowB).toContain('Opening a new chat…');
		expect(html.match(/aria-disabled="true"/g)).toHaveLength(2);
		expect(html).toMatch(/aria-label="Use in chat: Second"[^>]*aria-busy="true"/);
		expect(html).toContain('data-testid="lq-ai-saved-prompt-insert-b"');
		const idle = render(SavedPromptTable, { props: base }).body;
		expect(idle).not.toContain('aria-disabled="true"');
		expect(idle).not.toContain('Opening a new chat');
	});

	it('shows the failure as the one alert, or a status beside another, and links a stranded chat', () => {
		const alone = render(SavedPromptsAlerts, {
			props: { useError: USE_STASH_FAILURE, useStranded: chat('c7') }
		}).body;
		expect(alone).toMatch(/role="alert"[^>]*data-testid="lq-ai-saved-prompts-use-error"/);
		expect(alone).toMatch(/href="\/lq-ai\/chats\?id=c7"[^>]*>Open the new chat</);
		const beside = render(SavedPromptsAlerts, {
			props: { loadError: 'down', useError: "Couldn't start a chat: x" }
		}).body;
		expect(beside.match(/role="alert"/g)).toHaveLength(1);
		expect(beside).toMatch(/role="status"[^>]*data-testid="lq-ai-saved-prompts-use-error"/);
		expect(beside).not.toContain('Open the new chat');
	});
});

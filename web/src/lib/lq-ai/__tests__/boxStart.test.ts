/**
 * The message box on the matter page (
 * `matters/matterBoxStart.ts`): what one activation creates, where it goes, what it leaves for the
 * chat, what the box shows meanwhile and afterwards, and the alert under it.
 */
import { get } from 'svelte/store';
import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import { createHomeBoxStart } from '../home/home';
import { boxBusy } from '../chat/boxStart';
import { isSendKey, sendButtonLabel } from '../chat/messageBox';
import { runningStarts } from '../chat/startChat';
import { createBoxStart } from '../chat/boxStart';
import { matterCallbacks } from '../matters/matterBoxStart';
import { MATTER_STASH_FAILURE, createMatterBoxStart, matterStartKey } from '../matters/matterBoxStart';
import BoxStartAlert from '../components/BoxStartAlert.svelte';
import MessageBox from '../components/MessageBox.svelte';
import type { Chat, Project } from '../types';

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

const TEST_KEY = 'example';
const STASH_FAILURE = 'Storage unavailable';
function testBox(over: { createChat?: (id: string | null) => Promise<Chat>; stash?: (id: string, text: string) => boolean } = {}) {
	const deps = {
		createChat: vi.fn(async (_id: string | null) => chat('c1')),
		navigate: vi.fn(),
		focusBox: vi.fn(),
		stash: vi.fn((_id: string, _text: string) => true),
		...over
	};
	const box = createBoxStart({
		...deps,
		key: () => TEST_KEY,
		create: () => deps.createChat(null),
		failure: (error) => "Couldn't start the chat: " + (error as Error).message,
		strandedMessage: STASH_FAILURE
	});
	return { box, deps };
}

describe('Home box start', () => {
	it('creates one unscoped chat and passes the unsent text to the new chat', async () => {
		const createChat = vi.fn(async () => chat('c1'));
		const stash = vi.fn(() => true);
		const navigate = vi.fn();
		const box = createHomeBoxStart({ createChat, stash, navigate, focusBox: vi.fn() });
		box.draft.set('Review this NDA');
		await box.activate();
		expect(createChat).toHaveBeenCalledTimes(1);
		expect(createChat).toHaveBeenCalledWith(null);
		expect(stash).toHaveBeenCalledWith('c1', 'Review this NDA');
		expect(navigate).toHaveBeenCalledWith('/lq-ai/chats?id=c1');
		expect(get(box.draft)).toBe('');
	});
});

describe('Shared box start', () => {
	it('keeps the draft and reuses the chat if navigation fails', async () => {
		const { box, deps } = testBox();
		deps.navigate.mockRejectedValueOnce(new Error('Navigation failed'));
		box.draft.set('Unsent draft');
		await box.activate();
		expect(get(box.draft)).toBe('Unsent draft');
		expect(get(box.state).pending).toBe(false);
		await box.activate();
		expect(deps.createChat).toHaveBeenCalledTimes(1);
		expect(get(box.draft)).toBe('');
	});

	it('creates one chat in no matter, leaves the text for it, clears the draft and opens it by id', async () => {
		const { box, deps } = testBox();
		box.draft.set('Review this NDA');
		await box.activate();
		expect(deps.createChat).toHaveBeenCalledTimes(1);
		expect(deps.createChat).toHaveBeenCalledWith(null);
		expect(deps.stash).toHaveBeenCalledWith('c1', 'Review this NDA');
		expect(deps.navigate).toHaveBeenCalledWith('/lq-ai/chats?id=c1');
		expect(get(box.draft)).toBe('');
		expect(get(box.state)).toEqual({ pending: false, error: null, stranded: null });
		expect(deps.focusBox).not.toHaveBeenCalled();
	});

	it('does nothing for empty text', async () => {
		const { box, deps } = testBox();
		box.draft.set('  \n');
		await box.activate();
		expect(deps.createChat).not.toHaveBeenCalled();
	});

	it('is pending, and starts nothing more, while its chat is created', async () => {
		const created = deferred<Chat>();
		const { box, deps } = testBox({ createChat: vi.fn(() => created.promise) });
		box.draft.set('hello');
		const first = box.activate();
		expect(get(box.state).pending).toBe(true);
		expect(boxBusy(get(box.state), get(runningStarts), TEST_KEY)).toBe(true);
		await box.activate();
		await box.activate();
		created.resolve(chat('c1'));
		await first;
		expect(deps.createChat).toHaveBeenCalledTimes(1);
		expect(get(box.state).pending).toBe(false);
	});

	it('shows a later visit as busy while an earlier visit’s start runs, and that visit cannot start another', async () => {
		const created = deferred<Chat>();
		const left = testBox({ createChat: vi.fn(() => created.promise) });
		left.box.draft.set('first');
		const pending = left.box.activate();
		left.box.destroy();
		const back = testBox();
		expect(boxBusy(get(back.box.state), get(runningStarts), TEST_KEY)).toBe(true);
		back.box.draft.set('second');
		await back.box.activate();
		expect(back.deps.createChat).not.toHaveBeenCalled();
		created.resolve(chat('c1'));
		await pending;
		// The left visit neither carried its text nor opened the chat.
		expect(left.deps.stash).not.toHaveBeenCalled();
		expect(left.deps.navigate).not.toHaveBeenCalled();
		expect(boxBusy(get(back.box.state), get(runningStarts), TEST_KEY)).toBe(false);
	});

	it('keeps the text, says why and returns focus when the create fails', async () => {
		const { box, deps } = testBox({
			createChat: vi.fn(async () => {
				throw new Error('Chat service unavailable');
			})
		});
		box.draft.set('hello');
		await box.activate();
		expect(get(box.draft)).toBe('hello');
		expect(get(box.state)).toEqual({
			pending: false,
			error: "Couldn't start the chat: Chat service unavailable",
			stranded: null
		});
		expect(deps.focusBox).toHaveBeenCalledTimes(1);
		expect(deps.navigate).not.toHaveBeenCalled();
	});

	it('keeps a chat whose text could not be carried, links it, and reuses it on the next try', async () => {
		let allow = false;
		const { box, deps } = testBox({ stash: vi.fn(() => allow) });
		box.draft.set('hello');
		await box.activate();
		expect(get(box.state)).toEqual({ pending: false, error: STASH_FAILURE, stranded: chat('c1') });
		expect(get(box.draft)).toBe('hello');
		expect(deps.focusBox).toHaveBeenCalledTimes(1);
		expect(deps.navigate).not.toHaveBeenCalled();
		// Still refused: no second chat, the same one kept and linked.
		await box.activate();
		expect(deps.createChat).toHaveBeenCalledTimes(1);
		expect(get(box.state).stranded).toEqual(chat('c1'));
		// Allowed now: that same chat gets the text and opens.
		allow = true;
		await box.activate();
		expect(deps.createChat).toHaveBeenCalledTimes(1);
		expect(deps.navigate).toHaveBeenCalledWith('/lq-ai/chats?id=c1');
		expect(get(box.state).stranded).toBeNull();
	});

	it('activates on Enter only, not with Shift or while an input method composes', async () => {
		const { box, deps } = testBox();
		box.draft.set('hello');
		const key = (over: Partial<KeyboardEvent>) =>
			({ key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13, preventDefault: vi.fn(), ...over }) as unknown as KeyboardEvent;
		box.keydown(key({ isComposing: true }));
		box.keydown(key({ keyCode: 229 }));
		box.keydown(key({ shiftKey: true }));
		box.keydown(key({ key: 'a' }));
		await Promise.resolve();
		expect(deps.createChat).not.toHaveBeenCalled();
		const enter = key({});
		box.keydown(enter);
		expect(enter.preventDefault).toHaveBeenCalled();
		await vi.waitFor(() => expect(deps.navigate).toHaveBeenCalled());
	});
});

describe('matter page box start', () => {
	const matter = {
		id: 'm1',
		name: 'Kestrel',
		slug: 'kestrel',
		owner_id: 'u1',
		privileged: false,
		caller_access: 'read',
		created_at: '2026-01-01T00:00:00Z',
		updated_at: '2026-01-01T00:00:00Z'
	} as Project;

	it('creates the chat in this matter, as before', async () => {
		const createChat = vi.fn(async (_id: string | null) => chat('c1'));
		const navigate = vi.fn();
		const box = createMatterBoxStart({
			matter: () => matter,
			createChat,
			navigate,
			focusBox: vi.fn(),
			onStranded: vi.fn(),
			stash: () => true
		});
		box.draft.set('hello');
		await box.activate();
		expect(createChat).toHaveBeenCalledWith('m1');
		expect(navigate).toHaveBeenCalledWith('/lq-ai/chats?id=c1');
	});

	it('words a refusal for read-only access, and lists a stranded chat once', async () => {
		const onStranded = vi.fn();
		const refused = Object.assign(new Error('Not found'), { status: 404 });
		const failing = createMatterBoxStart({
			matter: () => matter,
			createChat: async () => {
				throw refused;
			},
			navigate: vi.fn(),
			focusBox: vi.fn(),
			onStranded
		});
		failing.draft.set('hello');
		await failing.activate();
		expect(get(failing.state).error).toBe(
			'You have read-only access to this matter, so you cannot start a chat in it.'
		);
		const stranding = createMatterBoxStart({
			matter: () => ({ ...matter, id: 'm2' }),
			createChat: async () => chat('c9'),
			navigate: vi.fn(),
			focusBox: vi.fn(),
			onStranded,
			stash: () => false
		});
		stranding.draft.set('hello');
		await stranding.activate();
		await stranding.activate();
		expect(get(stranding.state).error).toBe(MATTER_STASH_FAILURE);
		expect(onStranded).toHaveBeenCalledTimes(1);
	});

	it('has nothing to start in an archived or unloaded matter, and keys each matter apart', () => {
		expect(matterStartKey(null)).toBeNull();
		expect(matterStartKey({ id: 'm1', archived_at: '2026-01-01T00:00:00Z' })).toBeNull();
		expect(matterStartKey({ id: 'm1', archived_at: null })).toBe('matter:m1');
		expect(matterStartKey({ id: 'm1', archived_at: null })).not.toBe(TEST_KEY);
	});

	it('neither stashes nor opens a start from the matter the page has moved away from', async () => {
		const created = deferred<Chat>();
		const stash = vi.fn(() => true);
		const navigate = vi.fn();
		const box = createMatterBoxStart({
			matter: () => matter,
			createChat: () => created.promise,
			navigate,
			focusBox: vi.fn(),
			onStranded: vi.fn(),
			stash
		});
		box.draft.set('hello');
		const pending = box.activate();
		box.reset();
		created.resolve(chat('c1'));
		await pending;
		expect(stash).not.toHaveBeenCalled();
		expect(navigate).not.toHaveBeenCalled();
	});

	it('drops the draft, the alert and the stranded chat when the page moves to another matter', async () => {
		const box = createMatterBoxStart({
			matter: () => matter,
			createChat: async () => chat('c1'),
			navigate: vi.fn(),
			focusBox: vi.fn(),
			onStranded: vi.fn(),
			stash: () => false
		});
		box.draft.set('hello');
		await box.activate();
		box.reset();
		expect(get(box.draft)).toBe('');
		expect(get(box.state)).toEqual({ pending: false, error: null, stranded: null });
	});
});

describe('the box while a chat is created', () => {
	it('says "Opening…" when it does not send, and "Sending…" on the chat screen', () => {
		expect(sendButtonLabel(true, 'Open in a new chat')).toBe('Opening…');
		expect(sendButtonLabel(false, 'Open in a new chat')).toBe('Open in a new chat');
		expect(sendButtonLabel(true)).toBe('Sending…');
		expect(sendButtonLabel(false)).toBe('Send');
		const html = render(MessageBox, {
			props: { sendLabel: 'Open in a new chat', sending: true, readonly: true }
		}).body;
		expect(html).toContain('aria-label="Opening…"');
		expect(html).toMatch(/<textarea[^>]*readonly[^>]*aria-busy="true"/);
		expect(html).not.toMatch(/<textarea[^>]*disabled/);
		expect(render(MessageBox, { props: {} }).body).not.toMatch(/<textarea[^>]*readonly/);
	});

	it('treats a composing Enter as typing', () => {
		const e = { key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13 };
		expect(isSendKey(e)).toBe(true);
		expect(isSendKey({ ...e, keyCode: 229 })).toBe(false);
		expect(isSendKey({ ...e, isComposing: true })).toBe(false);
		expect(isSendKey({ ...e, shiftKey: true })).toBe(false);
	});

	it('draws one alert, with a link to a stranded chat', () => {
		const plain = render(BoxStartAlert, { props: { error: 'Nope', stranded: null } }).body;
		expect((plain.match(/role="alert"/g) ?? []).length).toBe(1);
		expect(plain).not.toContain('<a ');
		const linked = render(BoxStartAlert, { props: { error: 'Nope', stranded: chat('c7') } }).body;
		expect(linked).toContain('href="/lq-ai/chats?id=c7"');
		expect(render(BoxStartAlert, { props: { error: null } }).body).not.toContain('role="alert"');
	});
});

it('ignores late edits and archive completions across matter visits, including A → B → A', () => {
	let visit = 1;
	const update = vi.fn();
	const archive = vi.fn();
	const first = matterCallbacks('a', () => visit === 1, update, archive);
	first.update({ id: 'b' } as Project);
	for (visit of [2, 3]) {
		first.update({ id: 'a' } as Project);
		first.archived();
	}
	expect(update).not.toHaveBeenCalled();
	expect(archive).not.toHaveBeenCalled();
	const latest = matterCallbacks('a', () => visit === 3, update, archive);
	latest.update({ id: 'a' } as Project);
	latest.archived();
	expect(update).toHaveBeenCalledTimes(1);
	expect(archive).toHaveBeenCalledTimes(1);
});

/**
 * W046 — the left sidebar shows no chat title while access to that chat is being checked.
 *
 * A chat the shell already holds (here: created earlier, so it is in `chatsStore` and the
 * sidebar's list) is opened again after access to it has been removed, as Back then Forward
 * does. The chat panel's selection (`createChatSelection`, wired as ChatPanel wires it) holds the
 * chat off the screen until its messages read comes back; the sidebar, rendered in node
 * (`svelte/server`) at each step, must not show the title meanwhile.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';

import { chatsApi, messagesApi, projectsApi } from '../api';
import { createChatSelection } from '../chat/selection';
import ShellSidebar from '../components/ShellSidebar.svelte';
import {
	WITHHELD_CHAT_LABEL,
	chatTitleWithheld,
	createSidebarLists,
	reportChatAccessLost
} from '../sidebarLists';
import { activeChatStore, chatsStore, messagesStore } from '../stores';
import type { Chat, PaginatedMessages } from '../types';
import type { User } from '../nav';

vi.mock('../api', () => ({
	chatsApi: { getChat: vi.fn(), listChats: vi.fn() },
	messagesApi: { listMessages: vi.fn() },
	projectsApi: { getProject: vi.fn(), listProjects: vi.fn() },
	filesApi: { getFile: vi.fn() }
}));

const member: User = {
	id: 'u1',
	email: 'm@x',
	is_admin: false,
	must_change_password: false,
	role: 'member'
};
const TITLE = 'Fixture chat Alpha';
const secret: Chat = {
	id: 'chat-a',
	title: TITLE,
	owner_id: 'u1',
	project_id: null,
	created_at: '2026-12-01T00:00:00Z',
	updated_at: '2026-12-20T00:00:00Z'
};
const page: PaginatedMessages = {
	items: [{ id: 'm1', chat_id: 'chat-a', content: 'old', role: 'user', created_at: '' }],
	next_cursor: null
};

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: Error) => void;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}

function setup() {
	const lists = createSidebarLists({
		listProjects: () => new Promise(() => undefined),
		listChats: () => new Promise(() => undefined)
	});
	lists.seed({ projects: [], chats: [secret], loadedAt: 1 });
	chatsStore.set([secret]);
	// As ChatPanel wires it.
	const selection = createChatSelection(
		(chat) => activeChatStore.set(chat),
		() => undefined,
		() => activeChatStore.set(null)
	);
	const sidebar = (pathname: string, urlChatId: string | null = null) =>
		render(ShellSidebar, { props: { user: member, pathname, urlChatId, lists } }).body;
	return { lists, selection, sidebar };
}

const row = (body: string) =>
	body.match(/<a\b[^>]*data-sidebar-chat="chat-a"[^>]*>[\s\S]*?<\/a>/)?.[0] ?? null;

beforeEach(() => {
	vi.resetAllMocks();
	activeChatStore.set(null);
	messagesStore.set([]);
	vi.mocked(projectsApi.getProject).mockResolvedValue(undefined as never);
});

afterEach(() => {
	activeChatStore.set(null);
	chatsStore.set([]);
});

describe('the sidebar while a chat’s access is checked (W046)', () => {
	it('delayed denial: no title while the read is pending, and the row is gone after the 404', async () => {
		const { selection, sidebar } = setup();
		const read = deferred<PaginatedMessages>();
		vi.mocked(messagesApi.listMessages).mockReturnValueOnce(read.promise);

		// Before the address names it, the list shows the title it was read with.
		expect(sidebar('/lq-ai/settings/account')).toContain(TITLE);
		// Forward: the address names the chat before the panel has even asked.
		expect(sidebar('/lq-ai/chats', 'chat-a')).not.toContain(TITLE);

		const opening = selection.select('chat-a');
		await vi.waitFor(() => expect(messagesApi.listMessages).toHaveBeenCalled());
		const pending = sidebar('/lq-ai/chats', 'chat-a');
		expect(pending).not.toContain(TITLE);
		// The row keeps its place, so the list does not jump.
		expect(row(pending)).toContain(`>${WITHHELD_CHAT_LABEL}</span>`);

		read.reject(Object.assign(new Error('gone'), { status: 404 }));
		await expect(opening).rejects.toMatchObject({ status: 404 });
		const denied = sidebar('/lq-ai/chats', 'chat-a');
		expect(denied).not.toContain(TITLE);
		expect(row(denied)).toBeNull();
		expect(chatsApi.getChat).not.toHaveBeenCalled();
	});

	it('successful authorization: the title appears once access is confirmed', async () => {
		const { selection, sidebar } = setup();
		const read = deferred<PaginatedMessages>();
		vi.mocked(messagesApi.listMessages).mockReturnValueOnce(read.promise);

		const opening = selection.select('chat-a');
		await vi.waitFor(() => expect(messagesApi.listMessages).toHaveBeenCalled());
		expect(sidebar('/lq-ai/chats', 'chat-a')).not.toContain(TITLE);

		read.resolve(page);
		await opening;
		const open = sidebar('/lq-ai/chats', 'chat-a');
		expect(row(open)).toContain(TITLE);
		expect(row(open)).toContain('aria-current="page"');
	});

	it('recovery: Home after the denial shows no title', async () => {
		const { selection, sidebar } = setup();
		vi.mocked(messagesApi.listMessages).mockRejectedValueOnce(
			Object.assign(new Error('gone'), { status: 404 })
		);
		await expect(selection.select('chat-a')).rejects.toMatchObject({ status: 404 });
		selection.dispose();
		activeChatStore.set(null); // the panel unmounts on the way Home
		const home = sidebar('/lq-ai');
		expect(home).not.toContain(TITLE);
		expect(row(home)).toBeNull();
	});

	it('withholds only the chat the chats page is opening, and nothing elsewhere', () => {
		expect(chatTitleWithheld('/lq-ai/chats', 'chat-a', null)).toBe('chat-a');
		expect(chatTitleWithheld('/lq-ai/chats/', 'chat-a', 'chat-b')).toBe('chat-a');
		expect(chatTitleWithheld('/lq-ai/chats', 'chat-a', 'chat-a')).toBeNull();
		expect(chatTitleWithheld('/lq-ai/chats', null, null)).toBeNull();
		expect(chatTitleWithheld('/lq-ai', 'chat-a', null)).toBeNull();
		expect(chatTitleWithheld('/lq-ai/matters/m1', 'chat-a', null)).toBeNull();
	});

	it('keeps a denied row out once the shell has reported it', () => {
		const { sidebar } = setup();
		reportChatAccessLost('chat-a');
		chatsStore.set([]);
		expect(sidebar('/lq-ai')).not.toContain(TITLE);
	});
});

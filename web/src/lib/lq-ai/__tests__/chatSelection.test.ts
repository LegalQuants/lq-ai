import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chatsApi, filesApi, messagesApi, projectsApi } from '../api';
import { createChatSelection } from '../chat/selection';
import { createSidebarLists } from '../sidebarLists';
import { chatsStore, messagesStore, projectsStore } from '../stores';
import type { Chat, FileMeta, PaginatedMessages, Project } from '../types';

vi.mock('../api', () => ({
	chatsApi: { getChat: vi.fn() },
	messagesApi: { listMessages: vi.fn() },
	projectsApi: { getProject: vi.fn() },
	filesApi: { getFile: vi.fn() }
}));

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: Error) => void;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}

const chat = (id: string): Chat => ({
	id,
	title: id,
	owner_id: 'owner',
	project_id: id,
	created_at: '',
	updated_at: ''
});
const page = (id: string): PaginatedMessages => ({
	items: [{ id, chat_id: id, content: id, role: 'user', created_at: '' }],
	next_cursor: null
});
const project = (id: string): Project => ({
	id,
	name: id,
	slug: id,
	owner_id: 'owner',
	privileged: false,
	created_at: '',
	updated_at: '',
	attached_file_ids: [id]
});
const file = (id: string): FileMeta => ({
	id,
	filename: id,
	mime_type: 'text/plain',
	size_bytes: 1,
	owner_id: 'owner',
	created_at: ''
});

function panel() {
	const activate = vi.fn();
	const setFiles = vi.fn();
	const hold = vi.fn();
	return { activate, setFiles, hold, ...createChatSelection(activate, setFiles, hold) };
}

beforeEach(() => {
	vi.resetAllMocks();
	chatsStore.set([chat('b')]);
	messagesStore.set([]);
	projectsStore.set([project('a'), project('b')]);
	vi.mocked(messagesApi.listMessages).mockImplementation(async (id) => page(id));
	vi.mocked(projectsApi.getProject).mockImplementation(async (id) => project(id));
	vi.mocked(filesApi.getFile).mockImplementation(async (id) => file(id));
});

it.each(['resolve', 'reject'] as const)(
	'ignores a late chat lookup (%s) after a cached sidebar selection',
	async (outcome) => {
		const old = deferred<Chat>();
		vi.mocked(chatsApi.getChat).mockReturnValueOnce(old.promise);
		const view = panel();
		const opening = view.select('a');
		await view.select('b');
		if (outcome === 'resolve') old.resolve(chat('a'));
		else old.reject(new Error('gone'));
		await opening;
		expect(view.activate.mock.calls).toEqual([[chat('b')]]);
		expect(get(messagesStore)).toEqual(page('b').items);
	}
);

it.each(['resolve', 'reject'] as const)(
	'ignores a late message page (%s) and keeps the new project files',
	async (outcome) => {
		const old = deferred<PaginatedMessages>();
		vi.mocked(messagesApi.listMessages).mockReturnValueOnce(old.promise);
		const view = panel();
		const opening = view.select(chat('a'));
		await view.select('b');
		if (outcome === 'resolve') old.resolve(page('a'));
		else old.reject(new Error('gone'));
		await opening;
		expect(get(messagesStore)).toEqual(page('b').items);
		expect(projectsApi.getProject).toHaveBeenCalledTimes(1);
		expect(view.setFiles).toHaveBeenLastCalledWith([file('b')]);
	}
);

it('clears the previous thread and files on selection and drops a late attachment read', async () => {
	const oldFile = deferred<FileMeta>();
	vi.mocked(filesApi.getFile).mockReturnValueOnce(oldFile.promise);
	const view = panel();
	const opening = view.select(chat('a'));
	await vi.waitFor(() => expect(filesApi.getFile).toHaveBeenCalledWith('a'));
	const newer = view.select(chat('b'));
	expect(get(messagesStore)).toEqual([]);
	expect(view.setFiles).toHaveBeenLastCalledWith([]);
	await newer;
	oldFile.resolve(file('a'));
	await opening;
	expect(view.setFiles).toHaveBeenLastCalledWith([file('b')]);
});

it('discards a project response after unmount', async () => {
	const oldProject = deferred<Project>();
	vi.mocked(projectsApi.getProject).mockReturnValueOnce(oldProject.promise);
	const view = panel();
	const opening = view.select(chat('a'));
	await vi.waitFor(() => expect(projectsApi.getProject).toHaveBeenCalledWith('a'));
	view.dispose();
	oldProject.resolve({ ...project('a'), name: 'late' });
	await opening;
	expect(get(projectsStore)[0].name).toBe('a');
	expect(filesApi.getFile).not.toHaveBeenCalled();
});

it('preserves the displayed thread load when a pending navigation is abandoned', async () => {
	const old = deferred<PaginatedMessages>();
	vi.mocked(messagesApi.listMessages).mockReturnValueOnce(old.promise);
	const view = panel();
	const opening = view.select(chat('b'));
	const pending = view.begin();
	view.begin();
	await view.select(chat('a'), pending);
	old.resolve(page('b'));
	await opening;
	expect(view.activate.mock.calls).toEqual([[chat('b')]]);
	expect(get(messagesStore)).toEqual(page('b').items);
});

const denial = (status: number) => Object.assign(new Error('no'), { status });

it('a 404 on the messages of a chat already held is a denial: forgotten and thrown', async () => {
	vi.mocked(messagesApi.listMessages).mockRejectedValueOnce(denial(404));
	await expect(panel().select('b')).rejects.toMatchObject({ status: 404 });
	expect(chatsApi.getChat).not.toHaveBeenCalled();
	expect(get(chatsStore)).toEqual([]);
	expect(projectsApi.getProject).not.toHaveBeenCalled();
});

it.each(['password_change_required', 'mfa_enrollment_required'])(
	'keeps the chat on a 403 %s, an account gate, but does not open it',
	async (code) => {
		const lists = createSidebarLists({
			listProjects: async () => [],
			listChats: () => new Promise(() => undefined)
		});
		lists.seed({ chats: [chat('b')] });
		vi.mocked(messagesApi.listMessages).mockRejectedValueOnce(Object.assign(denial(403), { code }));
		const view = panel();
		await expect(view.select('b')).rejects.toMatchObject({ status: 403, code });
		expect(view.activate).not.toHaveBeenCalled();
		expect(get(chatsStore)).toEqual([chat('b')]);
		expect(get(lists).chats).toEqual([chat('b')]);
	}
);

it('drops a chat from the sidebar when its lookup is denied', async () => {
	const lists = createSidebarLists({
		listProjects: async () => [],
		listChats: () => new Promise(() => undefined)
	});
	lists.seed({ chats: [chat('a')] });
	vi.mocked(chatsApi.getChat).mockRejectedValueOnce(denial(404));
	await expect(panel().select('a')).rejects.toMatchObject({ status: 404 });
	expect(get(lists).chats).toEqual([]);
});

it('keeps the chat, unopened, when the messages fail for another reason', async () => {
	vi.mocked(messagesApi.listMessages).mockRejectedValueOnce(denial(500));
	const view = panel();
	await expect(view.select('b')).rejects.toMatchObject({ status: 500 });
	expect(view.activate).not.toHaveBeenCalled();
	expect(get(chatsStore)).toEqual([chat('b')]);
});

it('is how ChatPanel opens a chat: only openUrlChat selects, so every denial clears the screen', () => {
	const here = dirname(fileURLToPath(import.meta.url));
	const panel = readFileSync(resolve(here, '../components/ChatPanel.svelte'), 'utf8');
	expect(panel.match(/\bselectChat\([^)]*\)/g)).toEqual(['selectChat(id, current)']);
	expect(panel).toContain('if (initialChatId) void openUrlChat(initialChatId, current);');
});

describe('a chat from the shell copy shows no title until access is confirmed (W046)', () => {
	it('holds a cached chat off the screen until its messages read comes back', async () => {
		const read = deferred<PaginatedMessages>();
		vi.mocked(messagesApi.listMessages).mockReturnValueOnce(read.promise);
		const view = panel();
		const opening = view.select('b');
		await vi.waitFor(() =>
			expect(messagesApi.listMessages).toHaveBeenCalledWith('b', { limit: 100 })
		);
		expect(view.hold).toHaveBeenCalledTimes(1);
		expect(view.activate).not.toHaveBeenCalled();
		read.resolve(page('b'));
		await opening;
		expect(view.activate.mock.calls).toEqual([[chat('b')]]);
		expect(get(messagesStore)).toEqual(page('b').items);
	});

	it('never shows a cached chat whose messages read is denied', async () => {
		const read = deferred<PaginatedMessages>();
		vi.mocked(messagesApi.listMessages).mockReturnValueOnce(read.promise);
		const view = panel();
		const opening = view.select('b');
		await vi.waitFor(() => expect(messagesApi.listMessages).toHaveBeenCalled());
		read.reject(denial(404));
		await expect(opening).rejects.toMatchObject({ status: 404 });
		expect(view.hold).toHaveBeenCalledTimes(1);
		expect(view.activate).not.toHaveBeenCalled();
	});

	it.each([
		['a 500', () => denial(500)],
		[
			'a 403 password_change_required',
			() => Object.assign(denial(403), { code: 'password_change_required' })
		],
		[
			'a 403 mfa_enrollment_required',
			() => Object.assign(denial(403), { code: 'mfa_enrollment_required' })
		],
		['a network failure', () => new TypeError('Failed to fetch')]
	])(
		'never opens a cached chat whose access check failed with %s, and keeps it for a retry',
		async (_, error) => {
			vi.mocked(messagesApi.listMessages).mockRejectedValueOnce(error());
			const view = panel();
			await expect(view.select('b')).rejects.toBeTruthy();
			expect(view.hold).toHaveBeenCalledTimes(1);
			expect(view.activate).not.toHaveBeenCalled();
			expect(get(messagesStore)).toEqual([]);
			expect(get(chatsStore)).toEqual([chat('b')]);
			expect(projectsApi.getProject).not.toHaveBeenCalled();
			// The retry succeeds: now it opens.
			await expect(view.select('b')).resolves.toBeUndefined();
			expect(view.activate.mock.calls).toEqual([[chat('b')]]);
			expect(get(messagesStore)).toEqual(page('b').items);
		}
	);

	it('a failed retry that ends in a 404 forgets the chat', async () => {
		vi.mocked(messagesApi.listMessages)
			.mockRejectedValueOnce(denial(500))
			.mockRejectedValueOnce(denial(404));
		const view = panel();
		await expect(view.select('b')).rejects.toMatchObject({ status: 500 });
		expect(get(chatsStore)).toEqual([chat('b')]);
		await expect(view.select('b')).rejects.toMatchObject({ status: 404 });
		expect(view.activate).not.toHaveBeenCalled();
		expect(get(chatsStore)).toEqual([]);
	});

	it('opens nothing when the panel goes while the check is pending', async () => {
		const read = deferred<PaginatedMessages>();
		vi.mocked(messagesApi.listMessages).mockReturnValueOnce(read.promise);
		const view = panel();
		const opening = view.select('b');
		await vi.waitFor(() => expect(messagesApi.listMessages).toHaveBeenCalled());
		view.dispose();
		read.resolve(page('b'));
		await opening;
		expect(view.activate).not.toHaveBeenCalled();
		expect(get(messagesStore)).toEqual([]);
	});

	it('opens only the chat chosen last when the first check answers late', async () => {
		const late = deferred<PaginatedMessages>();
		chatsStore.set([chat('b'), chat('c')]);
		vi.mocked(messagesApi.listMessages).mockReturnValueOnce(late.promise);
		const view = panel();
		const first = view.select('b');
		await vi.waitFor(() =>
			expect(messagesApi.listMessages).toHaveBeenCalledWith('b', { limit: 100 })
		);
		await view.select('c');
		late.resolve(page('b'));
		await first;
		expect(view.activate.mock.calls).toEqual([[chat('c')]]);
		expect(get(messagesStore)).toEqual(page('c').items);
	});

	it('keeps a freshly confirmed chat open when only its messages fail, and says so', async () => {
		vi.mocked(chatsApi.getChat).mockResolvedValueOnce(chat('a'));
		vi.mocked(messagesApi.listMessages).mockRejectedValueOnce(denial(500));
		const view = panel();
		const result = await view.select('a');
		expect(result).toMatchObject({ threadError: { status: 500 } });
		expect(view.activate.mock.calls).toEqual([[chat('a')]]);
		expect(view.hold).not.toHaveBeenCalled();
		expect(get(messagesStore)).toEqual([]);
	});

	it('opens a chat the api has just returned at once, without holding', async () => {
		const read = deferred<PaginatedMessages>();
		vi.mocked(chatsApi.getChat).mockResolvedValueOnce(chat('a'));
		vi.mocked(messagesApi.listMessages).mockReturnValueOnce(read.promise);
		const view = panel();
		const opening = view.select('a');
		await vi.waitFor(() => expect(view.activate).toHaveBeenCalledWith(chat('a')));
		expect(view.hold).not.toHaveBeenCalled();
		read.resolve(page('a'));
		await opening;
	});

	it('ChatPanel clears the open chat to hold, and when it goes', () => {
		const here = dirname(fileURLToPath(import.meta.url));
		const src = readFileSync(resolve(here, '../components/ChatPanel.svelte'), 'utf8');
		expect(src).toMatch(
			/createChatSelection\(\s*activateChat,\s*\(files\) => \(projectFiles = files\),\s*(?:\/\/[^\n]*\s*)*\(\) => activeChatStore\.set\(null\)\s*\);/
		);
		expect(src).toMatch(/onDestroy\(\(\) => activeChatStore\.set\(null\)\);/);
	});
});

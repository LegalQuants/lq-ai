/**
 * Home's lists and getting-started card as plain objects (`home/homeLists.ts`): what they ask
 * for, what each section holds when its own request fails or is slow, and what hiding the card
 * remembers and does.
 */
import { get } from 'svelte/store';
import { describe, expect, it, vi } from 'vitest';
import {
	createChecklist,
	createHomeLists,
	homeListsBusy,
	readChecklistDone,
	type HomeListsApi
} from '../home/homeLists';
import { checklistHiddenKey, showChecklist } from '../home/home';
import type { Chat, PaginatedChats, Project, User } from '../types';

function matter(id: string, updated: string, extra: Partial<Project> = {}): Project {
	return {
		id,
		name: id,
		slug: id,
		owner_id: 'u1',
		privileged: false,
		created_at: '2026-01-01T00:00:00Z',
		updated_at: updated,
		...extra
	};
}
function chat(id: string): Chat {
	return { id, title: id, created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z' } as Chat;
}
const page = (items: Chat[]): PaginatedChats => ({ items, next_cursor: null }) as PaginatedChats;

function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function api(over: Partial<HomeListsApi> = {}) {
	return {
		listProjects: vi.fn(async (_o: { archived?: boolean }) => [] as Project[]),
		listChats: vi.fn(async (_o: { limit?: number }) => page([])),
		...over
	};
}

describe('createHomeLists', () => {
	it('asks for active matters and one page of five chats, both at once', async () => {
		const a = api();
		const lists = createHomeLists(a);
		expect(homeListsBusy(get(lists.state))).toBe(true);
		await lists.load();
		expect(a.listProjects).toHaveBeenCalledWith({ archived: false });
		expect(a.listChats).toHaveBeenCalledWith({ limit: 5 });
		expect(homeListsBusy(get(lists.state))).toBe(false);
	});

	it('shows the three most recently updated active matters, not the api order, and never more than five chats', async () => {
		const lists = createHomeLists(
			api({
				listProjects: async () => [
					matter('new', '2026-10-01T00:00:00Z'),
					matter('arch', '2026-10-30T00:00:00Z', { archived_at: '2026-10-30T00:00:00Z' }),
					matter('box', '2026-10-29T00:00:00Z', { is_sandbox: true }),
					matter('busy', '2026-10-20T00:00:00Z'),
					matter('mid', '2026-10-10T00:00:00Z'),
					matter('old', '2026-09-01T00:00:00Z')
				],
				listChats: async () => page(['a', 'b', 'c', 'd', 'e', 'f'].map(chat))
			})
		);
		await lists.load();
		const s = get(lists.state);
		expect(s.matters).toEqual({
			state: 'ready',
			items: [matter('busy', '2026-10-20T00:00:00Z'), matter('mid', '2026-10-10T00:00:00Z'), matter('new', '2026-10-01T00:00:00Z')]
		});
		expect(s.chats.items.map((c) => c.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
	});

	it('marks only the failed section as failed, and keeps the other', async () => {
		// The matters fail after the chats have arrived, so a failure that touched the chats shows.
		const matters = deferred<Project[]>();
		const lists = createHomeLists(
			api({
				listProjects: () => matters.promise,
				listChats: async () => page([chat('a')])
			})
		);
		const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const done = lists.load();
		await vi.waitFor(() => expect(get(lists.state).chats.state).toBe('ready'));
		matters.reject(new Error('down'));
		await done;
		quiet.mockRestore();
		const s = get(lists.state);
		expect(s.matters).toEqual({ state: 'error', items: [] });
		expect(s.chats).toEqual({ state: 'ready', items: [chat('a')] });
	});

	it('fills a section as soon as its own answer comes, while the other is still loading', async () => {
		const slow = deferred<Project[]>();
		const lists = createHomeLists(api({ listProjects: () => slow.promise, listChats: async () => page([chat('a')]) }));
		const done = lists.load();
		await vi.waitFor(() => expect(get(lists.state).chats.state).toBe('ready'));
		expect(get(lists.state).matters.state).toBe('loading');
		slow.resolve([]);
		await done;
		expect(get(lists.state).matters).toEqual({ state: 'ready', items: [] });
	});

	it('ignores an answer that comes after Home is left', async () => {
		const slow = deferred<Project[]>();
		const lists = createHomeLists(api({ listProjects: () => slow.promise }));
		const done = lists.load();
		lists.destroy();
		slow.resolve([matter('a', '2026-10-01T00:00:00Z')]);
		await done;
		expect(get(lists.state).matters.state).toBe('loading');
	});
});

describe('the getting-started card state', () => {
	const user = { id: 'u1', must_change_password: false } as User;

	it('maps each signal to its step', async () => {
		const done = await readChecklistDone(user, {
			isPasswordRotated: (u) => u?.id === 'u1',
			hasRunSkill: () => false,
			hasTriedEnhance: () => true,
			hasAttachedKnowledge: () => false,
			hasSavedSkill: async () => true
		});
		expect(done).toEqual({ password: true, skill: false, enhance: true, knowledge: false, 'saved-skill': true });
	});

	it('asks about the signed-in account where the browser remembers a step', async () => {
		const isUser = (id: string | undefined) => id === 'u1';
		const signals = {
			isPasswordRotated: () => false,
			hasRunSkill: isUser,
			hasTriedEnhance: isUser,
			hasAttachedKnowledge: isUser,
			hasSavedSkill: async () => false
		};
		const steps = { password: false, 'saved-skill': false };
		expect(await readChecklistDone(user, signals)).toEqual({ ...steps, skill: true, enhance: true, knowledge: true });
		expect(await readChecklistDone(null, signals)).toEqual({ ...steps, skill: false, enhance: false, knowledge: false });
	});

	it('is not drawn until its signals are read', async () => {
		const read = deferred<Record<string, boolean>>();
		const c = createChecklist({ userId: 'u1', read: () => read.promise, onHidden: vi.fn(), storage: memory() });
		expect(get(c.state)).toEqual({ done: null, hidden: false });
		expect(showChecklist(get(c.state).hidden, get(c.state).done)).toBe(false);
		const loading = c.load();
		read.resolve({ password: true });
		await loading;
		expect(showChecklist(get(c.state).hidden, get(c.state).done)).toBe(true);
	});

	it('remembers Hide for this account, then moves focus', () => {
		const store = memory();
		const onHidden = vi.fn();
		const c = createChecklist({ userId: 'u1', read: async () => ({}), onHidden, storage: store });
		c.hide();
		expect(get(c.state).hidden).toBe(true);
		expect(store.data[checklistHiddenKey('u1')]).toBe('true');
		expect(onHidden).toHaveBeenCalledTimes(1);
		// Hidden from the start next time, for this account only.
		expect(get(createChecklist({ userId: 'u1', read: async () => ({}), onHidden, storage: store }).state).hidden).toBe(true);
		expect(get(createChecklist({ userId: 'u2', read: async () => ({}), onHidden, storage: store }).state).hidden).toBe(false);
	});
});

function memory() {
	const data: Record<string, string> = {};
	return {
		data,
		getItem: (k: string) => data[k] ?? null,
		setItem: (k: string, v: string) => {
			data[k] = v;
		}
	};
}

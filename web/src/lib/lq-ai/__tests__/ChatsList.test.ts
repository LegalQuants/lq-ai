/**
 * All chats (P2.3, board #04): the pure list logic.
 */
import { describe, expect, it, vi } from 'vitest';

import type { Chat, Project } from '../types';
import { UPDATED_ANY } from '../lists/updated';
import {
	CHAT_STATUS_OPTIONS,
	MATTER_ALL,
	NO_MATTER,
	chatMatter,
	chatStatusFrom,
	chatTitle,
	filterChats,
	loadChatPages,
	matterIndex,
	matterOptions,
	matterToRequest,
	partialListNote
} from '../chat/chatsList';

const NOW = Date.parse('2026-12-04T12:00:00Z');
it('uses the current time when reapplying an Updated filter', () => {
	const clock = vi.spyOn(Date, 'now').mockReturnValue(NOW);
	try {
		const rows = [chat({ updated_at: ago(1) })];
		const filters = { query: '', matter: MATTER_ALL, updated: '1d' };
		expect(filterChats(rows, filters)).toHaveLength(1);
		clock.mockReturnValue(NOW + 1);
		expect(filterChats(rows, filters)).toHaveLength(0);
	} finally {
		clock.mockRestore();
	}
});

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

function project(over: Partial<Project> = {}): Project {
	return {
		id: 'p1',
		name: 'Kestrel',
		slug: 'kestrel',
		description: 'MSA renewal',
		owner_id: 'u1',
		privileged: false,
		minimum_inference_tier: null,
		attached_file_ids: [],
		attached_skill_names: [],
		attached_knowledge_base_ids: [],
		archived_at: null,
		share_scope: 'personal',
		created_at: ago(30),
		updated_at: ago(2),
		...over
	};
}

function chat(over: Partial<Chat> = {}): Chat {
	return {
		id: 'c1',
		title: 'Liability cap',
		owner_id: 'u1',
		project_id: null,
		archived_at: null,
		created_at: ago(10),
		updated_at: ago(1),
		...over
	};
}

describe('All chats: loading', () => {
	it('stops when the api has no more pages, and says so', async () => {
		const fetchPage = vi.fn(async (cursor?: string) =>
			cursor === undefined
				? { items: [chat({ id: '1' })], next_cursor: 'c2' }
				: { items: [chat({ id: '2' })], next_cursor: null }
		);
		const got = await loadChatPages(fetchPage, 5);
		expect(got.items.map((c) => c.id)).toEqual(['1', '2']);
		expect(got.nextCursor).toBeNull();
		expect(fetchPage).toHaveBeenCalledTimes(2);
	});

	it('stops at the page limit with the cursor left, so the list is known to be partial', async () => {
		let n = 0;
		const fetchPage = vi.fn(async () => {
			n += 1;
			return { items: [chat({ id: String(n) })], next_cursor: `c${n}` };
		});
		const got = await loadChatPages(fetchPage, 3);
		expect(got.items).toHaveLength(3);
		expect(got.nextCursor).toBe('c3');
	});

	it('continues from a cursor and keeps each chat once', async () => {
		const fetchPage = vi.fn(async (cursor?: string) => {
			expect(cursor).toBe('c9');
			return { items: [chat({ id: 'old' }), chat({ id: 'new' })], next_cursor: null };
		});
		const got = await loadChatPages(fetchPage, 2, 'c9', ['old']);
		expect(got.items.map((c) => c.id)).toEqual(['new']);
	});

	it('says the list is partial only while a cursor is left', () => {
		expect(partialListNote(500, true)).toBeNull();
		// The api pages by creation date: the note says "most recently created", not "newest",
		// and that search and Updated cover only what is loaded.
		const note = partialListNote(500, false)!;
		expect(note).toContain('500 most recently created chats');
		expect(note).toContain('search and the Updated filter cover only the chats loaded');
		expect(note).not.toContain('newest');
	});
});

describe('All chats: matters and filters', () => {
	const active = [project({ id: 'm1', name: 'Kestrel' }), project({ id: 'm2', name: 'Larkspur', privileged: true, minimum_inference_tier: 2 })];
	const archived = [project({ id: 'm3', name: 'Archive me', archived_at: ago(3) })];
	const index = matterIndex(active, archived);

	it('names a chat’s matter from either list, and never calls an unknown matter "No matter"', () => {
		expect(chatMatter(chat({ project_id: null }), index)).toEqual({ kind: 'none' });
		expect(chatMatter(chat({ project_id: 'm2' }), index)).toEqual({
			kind: 'known',
			matter: { id: 'm2', name: 'Larkspur', privileged: true, tierFloor: 2, archived: false }
		});
		expect(chatMatter(chat({ project_id: 'm3' }), index)).toMatchObject({
			kind: 'known',
			matter: { archived: true }
		});
		expect(chatMatter(chat({ project_id: 'gone' }), index)).toEqual({ kind: 'unknown', id: 'gone' });
	});

	it('offers All, No matter, then matters by name, marking an archived one', () => {
		expect(matterOptions(index)).toEqual([
			{ value: MATTER_ALL, label: 'All' },
			{ value: NO_MATTER, label: 'No matter' },
			{ value: 'm3', label: 'Archive me (archived)' },
			{ value: 'm1', label: 'Kestrel' },
			{ value: 'm2', label: 'Larkspur' }
		]);
	});

	it('asks the api for one matter only when one is chosen', () => {
		expect(matterToRequest(MATTER_ALL)).toBeNull();
		expect(matterToRequest(NO_MATTER)).toBeNull();
		expect(matterToRequest('m1')).toBe('m1');
	});

	it('filters the loaded chats by title, matter and updated', () => {
		const chats = [
			chat({ id: 'a', title: 'Liability cap', project_id: 'm1' }),
			chat({ id: 'b', title: '', project_id: null, updated_at: ago(20) }),
			chat({ id: 'c', title: 'Board minutes', project_id: 'm2' })
		];
		const run = (f: Partial<{ query: string; matter: string; updated: string }>) =>
			filterChats(chats, { query: '', matter: MATTER_ALL, updated: UPDATED_ANY, ...f }, NOW).map(
				(c) => c.id
			);
		expect(run({})).toEqual(['a', 'b', 'c']);
		expect(run({ query: 'CAP' })).toEqual(['a']);
		expect(run({ query: 'untitled' })).toEqual(['b']);
		expect(run({ matter: NO_MATTER })).toEqual(['b']);
		expect(run({ matter: 'm2' })).toEqual(['c']);
		expect(run({ updated: '7d' })).toEqual(['a', 'c']);
	});

	it('titles an untitled chat and reads Status as active unless archived', () => {
		expect(chatTitle({ title: '  ' })).toBe('Untitled chat');
		expect(chatTitle({ title: 'Kept' })).toBe('Kept');
		expect(chatStatusFrom('archived')).toBe('archived');
		expect(chatStatusFrom(null)).toBe('active');
		expect(CHAT_STATUS_OPTIONS[0].value).toBe('active');
	});
});

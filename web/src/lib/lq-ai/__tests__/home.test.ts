/**
 * Home's decisions (interface redesign P2.2): which matters it shows and in what order, what a
 * card says, the date line, the getting-started card's state, and the message box's start flow
 * (one chat per activation, nothing opened when the text cannot be left, no chat on empty text).
 */
import { describe, expect, it, vi } from 'vitest';
import {
	CHECKLIST_STEPS,
	HOME_STASH_FAILURE,
	checklistHiddenKey,
	createHomeStarter,
	fullDate,
	homeDateLabel,
	homeDateValue,
	homeStartFailure,
	matterCardContents,
	readChecklistHidden,
	recentlyUpdatedMatters,
	showChecklist,
	writeChecklistHidden
} from '../home/home';
import { homeTools } from '../home/tools';
import type { Chat, Project } from '../types';

function matter(id: string, updated: string, extra: Partial<Project> = {}): Project {
	return {
		id,
		name: `Matter ${id}`,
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

describe('recentlyUpdatedMatters', () => {
	it('orders by last update, not by the api order (newest created first)', () => {
		const list = [
			matter('new', '2026-10-01T00:00:00Z'),
			matter('old-but-busy', '2026-10-20T00:00:00Z'),
			matter('mid', '2026-10-10T00:00:00Z')
		];
		expect(recentlyUpdatedMatters(list).map((m) => m.id)).toEqual(['old-but-busy', 'mid', 'new']);
	});

	it('shows at most three by default and honours a limit', () => {
		const list = ['a', 'b', 'c', 'd'].map((id, i) => matter(id, `2026-10-0${i + 1}T00:00:00Z`));
		expect(recentlyUpdatedMatters(list)).toHaveLength(3);
		expect(recentlyUpdatedMatters(list, 1).map((m) => m.id)).toEqual(['d']);
	});

	it('leaves out archived matters and the try-it sandbox', () => {
		const list = [
			matter('arch', '2026-10-20T00:00:00Z', { archived_at: '2026-10-21T00:00:00Z' }),
			matter('box', '2026-10-19T00:00:00Z', { is_sandbox: true }),
			matter('ok', '2026-10-01T00:00:00Z')
		];
		expect(recentlyUpdatedMatters(list).map((m) => m.id)).toEqual(['ok']);
	});

	it('keeps the api order on a tie and puts an unreadable date last', () => {
		const list = [
			matter('bad', 'not a date'),
			matter('x', '2026-10-01T00:00:00Z'),
			matter('y', '2026-10-01T00:00:00Z')
		];
		expect(recentlyUpdatedMatters(list).map((m) => m.id)).toEqual(['x', 'y', 'bad']);
	});
});

describe('matterCardContents', () => {
	it('counts what the matter holds, in a fixed order, and never chats', () => {
		const m = matter('a', '2026-10-01T00:00:00Z', {
			attached_file_ids: ['f1', 'f2'],
			attached_knowledge_base_ids: ['k1'],
			attached_skill_names: ['s1']
		});
		expect(matterCardContents(m)).toBe('2 files · 1 knowledge base · 1 skill');
	});

	it('says so when nothing is attached, or the response carries no attachments', () => {
		expect(matterCardContents(matter('a', '2026-10-01T00:00:00Z'))).toBe('Nothing added yet');
	});
});

describe('the date line', () => {
	it('writes the date as the boards do, with a machine value', () => {
		const at = new Date(2026, 9, 20, 9, 30);
		expect(homeDateLabel(at)).toBe('Tuesday, 20 October 2026');
		expect(homeDateValue(at)).toBe('2026-10-20');
	});

	it('gives a full date for screen readers, and nothing for an unreadable one', () => {
		expect(fullDate('2026-10-21T12:00:00Z')).toBe('21 October 2026');
		expect(fullDate('nope')).toBe('');
		expect(fullDate(null)).toBe('');
	});
});

describe('the getting-started card', () => {
	it('keeps five steps with main destinations, Enhance included (F7 open)', () => {
		expect(CHECKLIST_STEPS.map((s) => s.href)).toEqual([
			'/lq-ai/change-password',
			'/lq-ai/chats',
			'/lq-ai/chats',
			'/lq-ai/knowledge',
			'/lq-ai/skills/new'
		]);
		expect(CHECKLIST_STEPS.some((s) => s.label === 'Try Enhance Prompt')).toBe(true);
	});

	it('waits for the signals, hides when hidden or when every step is done', () => {
		const none = Object.fromEntries(CHECKLIST_STEPS.map((s) => [s.id, false]));
		const all = Object.fromEntries(CHECKLIST_STEPS.map((s) => [s.id, true]));
		expect(showChecklist(false, null)).toBe(false);
		expect(showChecklist(false, none)).toBe(true);
		expect(showChecklist(true, none)).toBe(false);
		expect(showChecklist(false, all)).toBe(false);
		expect(showChecklist(false, { ...all, enhance: false })).toBe(true);
	});

	it('remembers hiding per account, and survives a browser that refuses storage', () => {
		const data: Record<string, string> = {};
		const store = {
			getItem: (k: string) => data[k] ?? null,
			setItem: (k: string, v: string) => {
				data[k] = v;
			}
		};
		expect(readChecklistHidden('u1', store)).toBe(false);
		expect(writeChecklistHidden('u1', store)).toBe(true);
		expect(data[checklistHiddenKey('u1')]).toBe('true');
		expect(readChecklistHidden('u1', store)).toBe(true);
		expect(readChecklistHidden('u2', store)).toBe(false);
		expect(readChecklistHidden(null, store)).toBe(false);
		const refusing = {
			getItem: () => {
				throw new Error('blocked');
			},
			setItem: () => {
				throw new Error('blocked');
			}
		};
		expect(readChecklistHidden('u1', refusing)).toBe(false);
		expect(writeChecklistHidden('u1', refusing)).toBe(false);
		expect(writeChecklistHidden('u1', undefined)).toBe(false);
	});
});

describe('the tools', () => {
	it('lists the board five first, then Enhance and Autonomous, with main destinations', () => {
		expect(homeTools(false).map((t) => [t.id, t.href])).toEqual([
			['apply-skill', '/lq-ai/skills'],
			['playbooks', '/lq-ai/playbooks'],
			['tabular', '/lq-ai/tabular'],
			['skill-creator', '/lq-ai/skills/new'],
			['knowledge', '/lq-ai/knowledge'],
			['enhance', '/lq-ai/chats'],
			['autonomous', '/lq-ai/settings/autonomous']
		]);
		expect(homeTools(true).find((t) => t.id === 'autonomous')?.href).toBe('/lq-ai/autonomous');
	});
});

describe('the message box start', () => {
	function deferred<T>() {
		let resolve!: (v: T) => void;
		let reject!: (e: unknown) => void;
		const promise = new Promise<T>((res, rej) => {
			resolve = res;
			reject = rej;
		});
		return { promise, resolve, reject };
	}

	it('creates one chat however often it is activated while starting, and opens it', async () => {
		const created = deferred<Chat>();
		const create = vi.fn(() => created.promise);
		const stash = vi.fn(() => true);
		const open = vi.fn();
		const start = createHomeStarter({ create, stash, open, current: () => true });
		const first = start('Review this NDA');
		const second = start('Review this NDA');
		const third = start('Review this NDA');
		created.resolve(chat('c1'));
		expect(await second).toBeNull();
		expect(await third).toBeNull();
		expect(await first).toEqual({ kind: 'opened', chat: chat('c1') });
		expect(create).toHaveBeenCalledTimes(1);
		expect(stash).toHaveBeenCalledWith('c1', 'Review this NDA');
		expect(open).toHaveBeenCalledTimes(1);
	});

	it('leaves the text for the new chat before opening it', async () => {
		const order: string[] = [];
		const start = createHomeStarter({
			create: async () => {
				order.push('create');
				return chat('c1');
			},
			stash: () => {
				order.push('stash');
				return true;
			},
			open: () => {
				order.push('open');
			},
			current: () => true
		});
		await start('hello');
		expect(order).toEqual(['create', 'stash', 'open']);
	});

	it('neither carries the text nor opens the chat once Home has been left', async () => {
		const created = deferred<Chat>();
		let mounted = true;
		const stash = vi.fn(() => true);
		const open = vi.fn();
		const start = createHomeStarter({ create: () => created.promise, stash, open, current: () => mounted });
		const pending = start('hello');
		mounted = false;
		created.resolve(chat('c1'));
		expect(await pending).toBeNull();
		expect(stash).not.toHaveBeenCalled();
		expect(open).not.toHaveBeenCalled();
	});

	it('does nothing for empty text', async () => {
		const create = vi.fn(async () => chat('c1'));
		const start = createHomeStarter({ create, stash: () => true, open: () => undefined, current: () => true });
		expect(await start('   \n')).toBeNull();
		expect(create).not.toHaveBeenCalled();
	});

	it('does not open the chat when the text cannot be left for it', async () => {
		const open = vi.fn();
		const start = createHomeStarter({
			create: async () => chat('c1'),
			stash: () => false,
			open,
			current: () => true
		});
		expect(await start('hello')).toEqual({
			kind: 'stranded',
			chat: chat('c1'),
			message: HOME_STASH_FAILURE
		});
		expect(open).not.toHaveBeenCalled();
	});

	it('reports a failed create, and can start again afterwards', async () => {
		let fail = true;
		const start = createHomeStarter({
			create: async () => {
				if (fail) throw new Error('Gateway unavailable');
				return chat('c2');
			},
			stash: () => true,
			open: () => undefined,
			current: () => true
		});
		expect(await start('hello')).toEqual({
			kind: 'failed',
			message: "Couldn't start the chat: Gateway unavailable"
		});
		fail = false;
		expect(await start('hello')).toEqual({ kind: 'opened', chat: chat('c2') });
	});

	it('words a failure without a message', () => {
		expect(homeStartFailure({})).toBe("Couldn't start the chat: unknown error");
	});
});

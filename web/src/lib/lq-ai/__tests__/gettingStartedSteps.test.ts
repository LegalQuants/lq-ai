/**
 * Home's "Run a skill on a document" and "Attach a knowledge base" steps, ticked by the code that
 * does those things and read back as Home reads them. `fetch` and the browser store are faked.
 *
 * `web/` has no DOM test environment, so the chat panel is rendered with `svelte/server`, which
 * runs its script. Stand-ins for its message box and message list keep the props they were given:
 * a test types and presses Send through those, and the panel's own code does the rest.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { render } from 'svelte/server';

interface Box {
	value: string;
	onSend: () => Promise<void>;
	onStop: () => void;
}
interface List {
	onGateApprove: () => Promise<void>;
	onRunSettled: (message: unknown, run: unknown) => Promise<void>;
}
const drawn = vi.hoisted(() => ({ box: null as unknown, list: null as unknown }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('../components/MessageBox.svelte', () => ({
	default: (_out: unknown, props: unknown) => void (drawn.box = props)
}));
vi.mock('../components/MessageList.svelte', () => ({
	default: (_out: unknown, props: unknown) => void (drawn.list = props)
}));

import ChatPanel from '../components/ChatPanel.svelte';
import { clearSession, setSession } from '../auth/store';
import * as signals from '../getting-started-signals';
import { readChecklistDone } from '../home/homeLists';
import { attachToMatter } from '../knowledge/attachToMatter';
import { sendTryItTurn } from '../skills/tryIt';
import { activeChatStore, messagesStore } from '../stores';
import type { Chat, User } from '../types';

const person = (id: string) => ({ id, must_change_password: false }) as User;
const signIn = (id: string) =>
	setSession({ access_token: `token-${id}`, expires_in: 900, user: person(id) });
const ticked = async (step: 'skill' | 'knowledge', id = 'u1') =>
	(await readChecklistDone(person(id), signals))[step];

type Answer = (init: RequestInit) => Response;
let answers: Record<string, Answer>;

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
const line = (frame: unknown) => `data: ${JSON.stringify(frame)}\n\n`;
const stream = (...frames: unknown[]) =>
	new Response(frames.map(line).join('') + 'data: [DONE]\n\n');

function blockStore(): void {
	const blocked = () => {
		throw new Error('blocked');
	};
	vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
}

beforeEach(() => {
	const stored: Record<string, string> = {};
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => stored[key] ?? null,
		setItem: (key: string, value: string) => void (stored[key] = value)
	});
	answers = {};
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string, init: RequestInit = {}) => {
			const path = String(url).replace('/api/v1', '').split('?')[0];
			const answer = answers[`${init.method ?? 'GET'} ${path}`];
			return answer ? answer(init) : json(404, { detail: 'not here' });
		})
	);
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
	signIn('u1');
});
afterEach(() => {
	clearSession();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const POST_MESSAGE = 'POST /chats/c1/messages';
const start = { type: 'start', lq_ai_message_id: 'm1', chat_id: 'c1' };
const delta = {
	type: 'delta',
	delta: 'Do',
	lq_ai_message_id: 'm1',
	applied_skills: ['nda-review']
};
const complete = (over: Record<string, unknown> = {}) => ({
	type: 'complete',
	lq_ai_message_id: 'm1',
	message: { id: 'm1', chat_id: 'c1', role: 'assistant', content: 'Done.' },
	applied_skills: ['nda-review'],
	applied_file_ids: ['f1'],
	...over
});

/** Opens chat c1 in the real panel. */
function openChat(): { box: Box; list: List } {
	activeChatStore.set({ id: 'c1', title: 'NDA', project_id: null } as unknown as Chat);
	// Reading `body` is what runs the render.
	void render(ChatPanel as never, { props: { initialChatId: 'c1' } } as never).body;
	return drawn as { box: Box; list: List };
}

/** Opens the chat, types a message and presses Send. */
async function send(): Promise<{ box: Box; list: List }> {
	const panel = openChat();
	panel.box.value = 'Review this NDA';
	await panel.box.onSend();
	return panel;
}
const lastMessage = () => get(messagesStore).at(-1)?.content;

describe('a message sent in a chat', () => {
	it('ticks the skill step when its answer used a skill and a document, for that account', async () => {
		answers[POST_MESSAGE] = () => stream(start, delta, complete());
		await send();
		expect(lastMessage()).toBe('Done.');
		expect(await ticked('skill')).toBe(true);
		expect(await ticked('skill', 'u2')).toBe(false);
	});

	it.each<[string, Answer]>([
		['used no skill', () => stream(start, complete({ applied_skills: [] }))],
		['had no document', () => stream(start, complete({ applied_file_ids: [] }))],
		['failed part-way', () => stream(start, delta, { detail: { code: 'x', message: 'Failed' } })],
		['broke off', () => stream(start, delta)],
		['was refused', () => json(500, { detail: 'down' })]
	])('does not tick when the answer %s', async (_why, answer) => {
		answers[POST_MESSAGE] = answer;
		await send();
		expect(get(messagesStore)).toHaveLength(2);
		expect(await ticked('skill')).toBe(false);
	});

	it('does not tick when the person stops the answer', async () => {
		answers[POST_MESSAGE] = ({ signal }) =>
			new Response(
				new ReadableStream({
					start(body) {
						body.enqueue(new TextEncoder().encode(line(start) + line(delta)));
						signal?.addEventListener('abort', () => body.error(new Error('stopped')));
					}
				})
			);
		const { box } = openChat();
		box.value = 'Review this NDA';
		const sending = box.onSend();
		await vi.waitFor(() => expect(lastMessage()).toBe('Do'));
		box.onStop();
		await sending;
		expect(await ticked('skill')).toBe(false);
	});

	it('ticks for the sender when someone else has signed in before the answer', async () => {
		answers[POST_MESSAGE] = () => {
			signIn('u2');
			return stream(start, complete());
		};
		await send();
		expect(await ticked('skill', 'u1')).toBe(true);
		expect(await ticked('skill', 'u2')).toBe(false);
	});

	it('still shows the answer when the browser store is blocked', async () => {
		answers[POST_MESSAGE] = () => stream(start, complete());
		const { box } = openChat();
		blockStore();
		box.value = 'Review this NDA';
		await box.onSend();
		expect(lastMessage()).toBe('Done.');
	});

	describe('that pauses for a tool approval', () => {
		/** Sends, approves the tool, and gets this as the resumed answer. */
		async function approve(resumed: Record<string, unknown>): Promise<void> {
			answers[POST_MESSAGE] = () =>
				stream(start, { type: 'tool_confirmation_required', pending_call_id: 'p1' });
			answers['POST /chats/c1/tool-calls/p1'] = () => stream(start, complete(resumed));
			const { list } = await send();
			expect(await ticked('skill')).toBe(false);
			await list.onGateApprove();
			expect(lastMessage()).toBe('Done.');
		}

		it('does not tick on the pause, nor when the resumed answer names no document', async () => {
			await approve({ applied_file_ids: [] });
			expect(await ticked('skill')).toBe(false);
		});

		it('ticks when the resumed answer names both', async () => {
			await approve({});
			expect(await ticked('skill')).toBe(true);
		});
	});
});

describe('a run answered in a chat', () => {
	/** The run finishes; its message is read again and names these skills. */
	async function settle(skills: string[], documents: unknown[]): Promise<void> {
		const row = {
			id: 'r1',
			chat_id: 'c1',
			role: 'assistant',
			content: 'A',
			applied_skills: skills
		};
		answers['GET /chats/c1/messages'] = () => json(200, { items: [row], next_cursor: null });
		await openChat().list.onRunSettled({ id: 'r1', chat_id: 'c1' }, { planning: { documents } });
	}
	const document = { number: 1, file_id: 'f1' };

	it('ticks the skill step when the run used an installed skill on a document', async () => {
		await settle(['contract-qa'], [document]);
		expect(await ticked('skill')).toBe(true);
	});

	it('does not tick without a skill (a failed run, or New harness) or without a document', async () => {
		await settle([], [document]);
		await settle(['contract-qa'], []);
		expect(await ticked('skill')).toBe(false);
	});
});

describe('a turn in the skill sandbox', () => {
	const reply = (over: Record<string, unknown> = {}) =>
		json(200, { ...complete(over), citations: [] });
	const turn = () => sendTryItTurn('c1', { content: 'Try it' });

	it('ticks the skill step by the same rule', async () => {
		answers[POST_MESSAGE] = () => reply({ applied_file_ids: [] });
		await turn();
		expect(await ticked('skill')).toBe(false);
		answers[POST_MESSAGE] = () => reply();
		expect((await turn()).message.content).toBe('Done.');
		expect(await ticked('skill')).toBe(true);
		expect(await ticked('skill', 'u2')).toBe(false);
	});

	it('does not tick when the send is refused', async () => {
		answers[POST_MESSAGE] = () => json(500, { detail: 'down' });
		await expect(turn()).rejects.toThrow();
		expect(await ticked('skill')).toBe(false);
	});
});

describe('attaching a knowledge base to a matter', () => {
	const ATTACH = 'POST /projects/p1/knowledge-bases';
	const accept = () => json(200, { id: 'p1' });
	const refuse = () => json(404, { detail: 'not found' });

	it('ticks the knowledge step once the server accepts, for that account', async () => {
		answers[ATTACH] = accept;
		await attachToMatter('p1', ['k1']);
		expect(await ticked('knowledge')).toBe(true);
		expect(await ticked('knowledge', 'u2')).toBe(false);
	});

	it('does not tick when the server refuses', async () => {
		answers[ATTACH] = refuse;
		await expect(attachToMatter('p1', ['k1'])).rejects.toThrow();
		expect(await ticked('knowledge')).toBe(false);
	});

	it('ticks for one accepted before another is refused, and still reports the refusal', async () => {
		answers[ATTACH] = ({ body }) => (String(body).includes('k1') ? accept() : refuse());
		await expect(attachToMatter('p1', ['k1', 'k2'])).rejects.toThrow();
		expect(await ticked('knowledge')).toBe(true);
	});

	it('ticks for the person who asked when someone else has signed in since', async () => {
		answers[ATTACH] = () => {
			signIn('u2');
			return accept();
		};
		await attachToMatter('p1', ['k1']);
		expect(await ticked('knowledge', 'u1')).toBe(true);
		expect(await ticked('knowledge', 'u2')).toBe(false);
	});

	it('still attaches every base when the browser store is blocked', async () => {
		blockStore();
		answers[ATTACH] = accept;
		await attachToMatter('p1', ['k1', 'k2']);
		expect(fetch).toHaveBeenCalledTimes(2);
	});
});

/**
 * The dialog and the sandbox pane keep these calls in handlers on plain buttons, which a server
 * render drops, so their source is read instead: neither they nor any other file may go round the
 * functions tested above.
 */
describe('nothing goes round them', () => {
	const src = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
	const files = ['lib/lq-ai', 'routes/lq-ai']
		.flatMap((root) =>
			readdirSync(join(src, root), { recursive: true }).map((name) => `${root}/${name}`)
		)
		.filter((name) => /\.(svelte|ts)$/.test(name) && !name.includes('__tests__'));
	const naming = (pattern: RegExp) =>
		files.filter((name) => pattern.test(readFileSync(join(src, name), 'utf8'))).sort();

	it('knowledge bases are attached only through attachToMatter, from the one dialog', () => {
		expect(naming(/\battachKnowledgeBase\b/)).toEqual([
			'lib/lq-ai/api/projectKnowledgeBases.ts',
			'lib/lq-ai/knowledge/attachToMatter.ts'
		]);
		expect(naming(/await attachToMatter\(projectId, ids\);/)).toEqual([
			'lib/lq-ai/components/AttachKBModal.svelte'
		]);
	});

	it('messages are posted only from the chat panel and the sandbox pane’s sendTryItTurn', () => {
		expect(naming(/\bmessagesApi\s*\.\s*(sendMessage|resumeToolCall)/)).toEqual([
			'lib/lq-ai/components/ChatPanel.svelte'
		]);
		expect(naming(/import \{[^}]*\bsendMessage[^}]*\} from/)).toEqual([
			'lib/lq-ai/skills/tryIt.ts'
		]);
		expect(naming(/await sendTryItTurn\(chatId, body\)/)).toEqual([
			'lib/lq-ai/components/SkillTryItPane.svelte'
		]);
	});
});

/**
 * The message box on a page that is not the chat screen (Home, the matter page): its draft, what
 * it shows while a chat is being created, and what one activation does. A plain object with
 * stores, so every decision is tested without a DOM; the pages only bind to it.
 *
 * One activation: nothing for empty text, or while a start is running (this page's, or one left
 * running by an earlier visit: `startChatOnce` holds it by key). Otherwise the chat is created,
 * the text left for it and the chat opened at its address, which carries only its id; the draft
 * is cleared on success. When the text cannot be left, the chat is kept as "stranded" and the
 * next activation tries again with that same chat instead of creating another. A failure or a
 * stranded chat puts focus back in the box. Once the page is gone (`destroy`) or has moved on
 * (`reset`, a different matter), a start still running neither stashes nor opens.
 */
import { get, writable, type Readable } from 'svelte/store';
import type { Chat } from '../types';
import { chatHref } from '../run/links';
import { isSendKey } from './messageBox';
import { startChatOnce } from './startChat';

export interface BoxStartState {
	/** This page's start is running: the box is read-only and says "Opening…". */
	pending: boolean;
	/** The one alert under the box, or null. */
	error: string | null;
	/** A chat created but not given its text; the alert links to it and the next try reuses it. */
	stranded: Chat | null;
}

export interface BoxStartOptions {
	/** The start's key ("home", "matter:<id>"), or null when there is nothing to start in. */
	key: () => string | null;
	create: () => Promise<Chat>;
	stash: (chatId: string, text: string) => boolean;
	navigate: (href: string) => Promise<void> | void;
	focusBox: () => void;
	failure: (error: unknown) => string;
	strandedMessage: string;
	/** Told once when a new chat is stranded (the matter page lists it). */
	onStranded?: (chat: Chat) => void;
}

const IDLE: BoxStartState = { pending: false, error: null, stranded: null };

/** Whether the box is busy: this page's start, or one still running under its key. */
export function boxBusy(
	state: Pick<BoxStartState, 'pending'>,
	running: ReadonlySet<string>,
	key: string | null
): boolean {
	return state.pending || (key !== null && running.has(key));
}

export function createBoxStart(opts: BoxStartOptions) {
	const draft = writable('');
	const state = writable<BoxStartState>({ ...IDLE });
	let alive = true;
	let generation = 0;

	async function activate(): Promise<void> {
		const before = get(state);
		const text = get(draft);
		if (before.pending || !text.trim()) return;
		const key = opts.key();
		if (!key) return;
		const gen = generation;
		const stranded = before.stranded;
		state.set({ pending: true, error: null, stranded });
		const current = () => alive && gen === generation;
		const result = await startChatOnce(key, {
			create: stranded ? async () => stranded : opts.create,
			stash: (chatId) => opts.stash(chatId, text),
			open: async (chat) => {
				await opts.navigate(chatHref(chat.id));
				if (current()) draft.set('');
			},
			current
		});
		if (!current()) return;
		switch (result.kind) {
			case 'opened':
				state.set({ ...IDLE });
				return;
			case 'stranded':
				state.set({ pending: false, error: opts.strandedMessage, stranded: result.chat });
				if (!stranded) opts.onStranded?.(result.chat);
				opts.focusBox();
				return;
			case 'failed':
				state.set({ pending: false, error: opts.failure(result.error), stranded: result.chat ?? stranded });
				opts.focusBox();
				return;
			default:
				// 'busy': a start left running by an earlier visit; the box stays as it was.
				state.set({ ...before, pending: false });
		}
	}

	/** Enter (not Shift+Enter, not while an input method composes) activates the box. */
	function keydown(e: KeyboardEvent): void {
		if (!isSendKey(e)) return;
		e.preventDefault();
		void activate();
	}

	/** The page moved on (another matter): drop the draft, the alert and any stranded chat. */
	function reset(): void {
		generation += 1;
		draft.set('');
		state.set({ ...IDLE });
	}

	/** The page is gone: a start still running neither stashes nor opens. */
	function destroy(): void {
		alive = false;
	}

	return {
		draft,
		state: { subscribe: state.subscribe } as Readable<BoxStartState>,
		activate,
		keydown,
		reset,
		destroy
	};
}

export type BoxStart = ReturnType<typeof createBoxStart>;

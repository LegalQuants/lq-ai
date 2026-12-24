/**
 * Starting a chat from a page that is not the chat screen (P2.3): All chats' "New chat", the
 * matter page's message box and Saved prompts' "Use in chat".
 */
import { writable, type Readable } from 'svelte/store';
import { currentSessionGeneration, getCurrentUser } from '../auth/store';
import type { Chat } from '../types';

/**
 * Wrap an async action so a second activation while the first is still running does nothing
 * (a double click must not create two chats). The returned function says whether it ran.
 */
export function singleFlight<A extends unknown[]>(
	fn: (...args: A) => Promise<void>
): (...args: A) => Promise<boolean> {
	let running = false;
	return async (...args: A) => {
		if (running) return false;
		running = true;
		try {
			await fn(...args);
			return true;
		} finally {
			running = false;
		}
	};
}

/**
 * Starts that are still running, by key ("home", "matter:<id>"). Held for the module's life, not a
 * component's: a page left and come back to while its chat is being created sees the start still
 * running and cannot create a second chat. A matter's key does not block Home's.
 */
const running = new Set<string>();
const runningStore = writable<ReadonlySet<string>>(new Set());
/** The keys of the starts still running, for a page that mounts while its own is. */
export const runningStarts: Readable<ReadonlySet<string>> = { subscribe: runningStore.subscribe };

function setRunning(key: string, on: boolean): void {
	if (on) running.add(key);
	else running.delete(key);
	runningStore.set(new Set(running));
}

export type StartOutcome =
	/** The chat was created, its text left for it, and it was opened. */
	| { kind: 'opened'; chat: Chat }
	/** The chat exists but its text could not be left for it: nothing was opened. */
	| { kind: 'stranded'; chat: Chat }
	/**
	 * The page was left (or moved to another matter) before the chat existed: its text was not
	 * left for it and it was not opened, so nobody is pulled into a chat they walked away from.
	 */
	| { kind: 'left'; chat: Chat }
	/** A start with the same key is still running: nothing was done. */
	| { kind: 'busy' }
	/** The create failed; nothing was left behind. */
	| { kind: 'failed'; error: unknown; chat?: Chat };

/**
 * Start a chat with text from a page that is not the chat screen, at most one at a time per
 * `key` for as long as the request runs: create it, then, only if the page is still the one that
 * asked (`current`), leave the text for it and open it.
 */
export async function startChatOnce(
	key: string,
	steps: {
		create: () => Promise<Chat>;
		stash?: (chatId: string) => boolean;
		open: (chat: Chat) => Promise<void> | void;
		current: () => boolean;
	}
): Promise<StartOutcome> {
	if (running.has(key)) return { kind: 'busy' };
	const generation = currentSessionGeneration();
	const owner = getCurrentUser()?.id;
	setRunning(key, true);
	try {
		let chat: Chat;
		try {
			chat = await steps.create();
		} catch (error) {
			return { kind: 'failed', error };
		}
		if (!steps.current() || generation !== currentSessionGeneration() || owner !== getCurrentUser()?.id) return { kind: 'left', chat };
		if (steps.stash && !steps.stash(chat.id)) return { kind: 'stranded', chat };
		try {
			await steps.open(chat);
		} catch (error) {
			return { kind: 'failed', error, chat };
		}
		return { kind: 'opened', chat };
	} finally {
		setRunning(key, false);
	}
}

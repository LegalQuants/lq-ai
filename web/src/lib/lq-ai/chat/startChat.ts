/**
 * Starting a chat from a page that is not the chat screen (P2.3): All chats' "New chat", the
 * matter page's message box and Saved prompts' "Use in chat".
 */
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

export type OpenWithText =
	| { ok: true; chat: Chat }
	/** The chat exists, but its text could not be left for it: nothing was opened. */
	| { ok: false; chat: Chat };

/**
 * Create a chat, leave `text` for it, then open it, in that order: the prefill is bound to the new
 * chat's id, so it can only be left once the chat exists, and the chat is opened only once its
 * text is waiting. When the text cannot be left, the chat is not opened, so the page keeps the
 * text where it is. A failed create throws, with nothing left behind.
 */
export async function openNewChatWithText(steps: {
	create: () => Promise<Chat>;
	stash: (chatId: string) => boolean;
	open: (chat: Chat) => Promise<void> | void;
}): Promise<OpenWithText> {
	const chat = await steps.create();
	if (!steps.stash(chat.id)) return { ok: false, chat };
	await steps.open(chat);
	return { ok: true, chat };
}

/**
 * Saved prompts' "Use in chat" (P2.3's behaviour, on the P2.6 table): start a new chat outside any
 * matter, leave the prompt's text for that chat only, and open it, where the text fills the
 * message box, unsent. It goes through the same mechanism as Home's and the matter page's box
 * (`chat/startChat.ts` `startChatOnce`): the chat is created first, the text is left under its id
 * (`chat/composerPrefill.ts`, session storage, never the address) and only then is it opened.
 *
 * A plain object with a store, so every decision is tested without a DOM; the page passes the
 * real steps and binds to the state.
 *
 * - One start at a time for the whole page, under SAVED_PROMPTS_START_KEY: a second activation
 *   (the same row twice, or another row) while a chat is being created does nothing, and so does
 *   one after leaving and coming back while that create is still running (the key is held for
 *   the module's life, not the page's).
 * - Leaving the page (`destroy`) before the chat exists: the text is not left and nothing opens.
 * - The text cannot be left (storage refused): the chat is not opened; the page says so, links to
 *   the new chat, and the next "Use in chat" on the same prompt reuses that chat, not a new one.
 * - The create fails: the page says why; focus goes back to the button that was pressed.
 */
import { get, writable, type Readable } from 'svelte/store';
import type { Chat, SavedPrompt } from '../types';
import { startChatOnce } from '../chat/startChat';

/**
 * The start's key. One for the page, not one per prompt: two prompts started at once would
 * create two chats and open whichever came back last, so one start at a time is the plain rule.
 * It is not Home's ("home") or a matter's ("matter:<id>"), so it neither blocks nor is blocked
 * by theirs.
 */
export const SAVED_PROMPTS_START_KEY = 'saved-prompts';

/** Said when the chat was created but this browser would not hold the prompt for it. */
export const USE_STASH_FAILURE =
	'A chat was started, but this browser would not carry the prompt to it. Copy the prompt, then open the chat.';

/** Said when the chat could not be created. */
export function useInChatFailure(error: unknown): string {
	const message = error instanceof Error && error.message ? error.message : 'unknown error';
	return `Couldn't start a chat: ${message}`;
}

/** The real work of one start, given the prompt's text (the page passes the real calls). */
export interface UseSteps {
	create: () => Promise<Chat>;
	stash: (chatId: string) => boolean;
	open: (chat: Chat) => Promise<void> | void;
}

export interface UseInChatState {
	/** The prompt whose chat is being created on this page, or null. */
	pendingId: string | null;
	/** The one message about the last start, or null. */
	error: string | null;
	/** A chat created but not opened after storage or navigation failed. */
	stranded: { promptId: string; chat: Chat } | null;
}

const IDLE: UseInChatState = { pendingId: null, error: null, stranded: null };

/** Whether "Use in chat" is busy: this page's start, or one still running under the key. */
export function useInChatBusy(
	state: Pick<UseInChatState, 'pendingId'>,
	running: ReadonlySet<string>
): boolean {
	return state.pendingId !== null || running.has(SAVED_PROMPTS_START_KEY);
}

export function createUseInChat(opts: {
	steps: (text: string) => UseSteps;
	/** Put focus back on the pressed row's "Use in chat" button. */
	focusButton: (promptId: string) => void;
}) {
	const state = writable<UseInChatState>({ ...IDLE });
	let alive = true;

	async function activate(prompt: SavedPrompt): Promise<void> {
		const before = get(state);
		if (before.pendingId !== null) return;
		// Only a retry of the same prompt reuses the chat its text could not reach.
		const reuse = before.stranded?.promptId === prompt.id ? before.stranded.chat : null;
		state.set({ pendingId: prompt.id, error: null, stranded: before.stranded });
		const steps = opts.steps(prompt.prompt_text);
		const result = await startChatOnce(SAVED_PROMPTS_START_KEY, {
			create: reuse ? async () => reuse : steps.create,
			stash: steps.stash,
			open: steps.open,
			current: () => alive
		});
		if (!alive) return;
		switch (result.kind) {
			case 'opened':
				state.set({ ...IDLE });
				return;
			case 'stranded':
				state.set({
					pendingId: null,
					error: USE_STASH_FAILURE,
					stranded: { promptId: prompt.id, chat: result.chat }
				});
				opts.focusButton(prompt.id);
				return;
			case 'failed':
				state.set({
					pendingId: null,
					error: result.chat
						? 'The chat was created but could not be opened. Try again to open the same chat.'
						: useInChatFailure(result.error),
					stranded: result.chat ? { promptId: prompt.id, chat: result.chat } : null
				});
				opts.focusButton(prompt.id);
				return;
			default:
				// 'busy' (a start left running by an earlier visit), or 'left'.
				state.set({ ...before, pendingId: null });
		}
	}

	/** The page is gone: a start still running neither leaves its text nor opens. */
	function destroy(): void {
		alive = false;
	}

	return {
		state: { subscribe: state.subscribe } as Readable<UseInChatState>,
		activate,
		destroy
	};
}

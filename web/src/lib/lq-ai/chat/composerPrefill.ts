/**
 * The one-shot message box prefill. A page that sends someone to a chat with text to send puts
 * the text here; ChatPanel reads it and clears it once the chat is open (Saved prompts' "Use in
 * chat", and the matter page's message box since P2.3). Session storage, not the address, keeps
 * legal text out of referrers, server logs and the browser's history.
 */
export const COMPOSER_PREFILL_KEY = 'lq-ai:composer-prefill';

type StorageLike = Pick<Storage, 'setItem'>;

/**
 * Leave `text` for the next chat that opens. Returns false when the browser refuses storage
 * (private mode, blocked site data), so the page can keep the text where it is instead of
 * losing it.
 */
export function stashComposerPrefill(
	text: string,
	storage: StorageLike | undefined = typeof window === 'undefined' ? undefined : window.sessionStorage
): boolean {
	if (!storage) return false;
	try {
		storage.setItem(COMPOSER_PREFILL_KEY, text);
		return true;
	} catch {
		return false;
	}
}

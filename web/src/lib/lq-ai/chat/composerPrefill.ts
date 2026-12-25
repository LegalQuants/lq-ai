/**
 * The one-shot message box prefill, bound to one chat. A page that opens a new chat with text for
 * its message box (Saved prompts' "Use in chat", the matter page's box) creates the chat first,
 * leaves the text here under that chat's id, and opens `/lq-ai/chats?id=…`. ChatPanel takes it
 * when that chat opens, and only then. Taking it always clears it, so an entry for another chat,
 * or one older than `PREFILL_MAX_AGE_MS`, is discarded and never applied to whatever chat opens
 * next. Session storage, not the address, keeps legal text out of referrers, server logs and the
 * browser's history.
 */
export const COMPOSER_PREFILL_KEY = 'lq-ai:composer-prefill';
/** An entry not taken within this long (the chat never opened) is discarded. */
export const PREFILL_MAX_AGE_MS = 5 * 60 * 1000;

export function discardComposerPrefill(): void {
	try {
		sessionStore()?.removeItem(COMPOSER_PREFILL_KEY);
	} catch {
		// The identity check on read still applies when storage is unavailable.
	}
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function sessionStore(): StorageLike | undefined {
	try {
		return typeof window === 'undefined' ? undefined : window.sessionStorage;
	} catch {
		return undefined;
	}
}

/**
 * Leave `text` for the chat `chatId`. Returns false when the browser refuses storage (private
 * mode, blocked site data), so the page can keep the text where it is instead of losing it.
 */
export function stashComposerPrefill(
	chatId: string,
	text: string,
	owner: string | undefined,
	storage: Pick<Storage, 'setItem'> | undefined = sessionStore(),
	now: number = Date.now()
): boolean {
	if (!storage || !owner) return false;
	try {
		storage.setItem(COMPOSER_PREFILL_KEY, JSON.stringify({ chatId, owner, text, at: now }));
		return true;
	} catch {
		return false;
	}
}

/**
 * The text left for `chatId`, or null. Always clears the entry: one for another chat, an old one,
 * or one in an older format (plain text, from before it was bound to a chat) is dropped unused.
 */
export function takeComposerPrefill(
	chatId: string,
	owner: string | undefined,
	storage: StorageLike | undefined = sessionStore(),
	now: number = Date.now()
): string | null {
	if (!storage) return null;
	let raw: string | null;
	try {
		raw = storage.getItem(COMPOSER_PREFILL_KEY);
		if (raw === null) return null;
		storage.removeItem(COMPOSER_PREFILL_KEY);
	} catch {
		return null;
	}
	try {
		const entry = JSON.parse(raw) as { owner?: unknown; chatId?: unknown; text?: unknown; at?: unknown };
		if (!owner || entry?.owner !== owner || entry.chatId !== chatId || typeof entry.text !== 'string') return null;
		if (typeof entry.at !== 'number' || now - entry.at > PREFILL_MAX_AGE_MS || entry.at > now + 60_000)
			return null;
		return entry.text;
	} catch {
		return null;
	}
}

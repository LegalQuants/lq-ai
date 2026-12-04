/**
 * All chats (interface redesign P2.3; board #04; C24, C42): pure helpers, so vitest covers them
 * without a DOM.
 *
 * What the page loads, and why:
 *
 * - `GET /chats` pages of 100, newest first, until a few pages are in; the rest stay behind the
 *   cursor and "Load older chats" fetches them. The page never claims a complete list (a count,
 *   or "no chats match") while a cursor is left.
 * - Without a matter chosen the api lists the caller's own chats only. With Matter set to one
 *   matter the page asks for that matter (`project_id`), which lists every author's chats in a
 *   matter the caller can read, as `/lq-ai/chats?project_id=…` and the matter page always have.
 * - Status is the api's `archived` flag (archived chats only, or active chats only).
 * - `GET /projects` twice (active, with the sandbox, and archived) names each chat's matter.
 *
 * Search (titles), "No matter" and Updated filter what is loaded. The api's own filters (A1:
 * `updated_within`, `skill`) would move Updated to the request and add Skill; a text search would
 * use `GET /chats/search`, which covers active chats only.
 */
import type { Chat, PaginatedChats, Project } from '../types';
import { updatedWithin } from '../lists/updated';

export const CHATS_PAGE_SIZE = 100;
/** Pages fetched before the page shows the list; more load on request. */
export const CHATS_FIRST_PAGES = 5;

export interface ChatPages {
	items: Chat[];
	/** The cursor of the next page, or null when the api has no more. */
	nextCursor: string | null;
}

/**
 * Fetch up to `maxPages` pages starting at `cursor`, keeping each chat once (a chat created while
 * paging can shift a row onto the next page). Stops early when the api says there is no more.
 */
export async function loadChatPages(
	fetchPage: (cursor: string | undefined) => Promise<PaginatedChats>,
	maxPages: number,
	cursor?: string,
	seen: Iterable<string> = []
): Promise<ChatPages> {
	const ids = new Set(seen);
	const items: Chat[] = [];
	let next: string | null = cursor ?? null;
	for (let i = 0; i < maxPages; i += 1) {
		const page = await fetchPage(next ?? undefined);
		for (const chat of page.items) {
			if (ids.has(chat.id)) continue;
			ids.add(chat.id);
			items.push(chat);
		}
		next = page.next_cursor;
		if (!next) break;
	}
	return { items, nextCursor: next };
}

/** What the Matter column knows about a chat's matter. */
export interface ChatMatterInfo {
	id: string;
	name: string;
	privileged: boolean;
	tierFloor: number | null;
	archived: boolean;
}

export type ChatMatter =
	| { kind: 'none' }
	| { kind: 'known'; matter: ChatMatterInfo }
	/** In a matter whose name the page could not load: never shown as "No matter". */
	| { kind: 'unknown'; id: string };

/** Every matter the page loaded, by id (active and archived lists together). */
export function matterIndex(...lists: Project[][]): Map<string, ChatMatterInfo> {
	const out = new Map<string, ChatMatterInfo>();
	for (const list of lists) {
		for (const p of list) {
			out.set(p.id, {
				id: p.id,
				name: p.name,
				privileged: p.privileged,
				tierFloor: p.minimum_inference_tier ?? null,
				archived: !!p.archived_at
			});
		}
	}
	return out;
}

export function chatMatter(chat: Chat, matters: Map<string, ChatMatterInfo>): ChatMatter {
	if (!chat.project_id) return { kind: 'none' };
	const matter = matters.get(chat.project_id);
	return matter ? { kind: 'known', matter } : { kind: 'unknown', id: chat.project_id };
}

/** Filter value meaning "every chat": empty, never a matter id. */
export const MATTER_ALL = '';
/** Filter value meaning "chats in no matter": not a uuid, so never a matter id. */
export const NO_MATTER = 'none';

/**
 * The Matter filter's options: All, No matter, then every matter by name (an archived one says
 * so, since its chats stay listed). Two matters with one name keep apart by id.
 */
export function matterOptions(matters: Map<string, ChatMatterInfo>): { value: string; label: string }[] {
	const sorted = [...matters.values()].sort(
		(a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
	);
	return [
		{ value: MATTER_ALL, label: 'All' },
		{ value: NO_MATTER, label: 'No matter' },
		...sorted.map((m) => ({ value: m.id, label: m.archived ? `${m.name} (archived)` : m.name }))
	];
}

/** The matter to ask the api for, or null to ask for the caller's own chats. */
export function matterToRequest(value: string): string | null {
	return value === MATTER_ALL || value === NO_MATTER ? null : value;
}

export type ChatStatus = 'active' | 'archived';
export const CHAT_STATUS_OPTIONS: { value: ChatStatus; label: string }[] = [
	{ value: 'active', label: 'Active' },
	{ value: 'archived', label: 'Archived' }
];
export function chatStatusFrom(value: string | null | undefined): ChatStatus {
	return value === 'archived' ? 'archived' : 'active';
}

export interface ChatFilters {
	query: string;
	matter: string;
	updated: string;
}

/** A chat's title as the lists show it. */
export function chatTitle(chat: Pick<Chat, 'title'>): string {
	return chat.title?.trim() ? chat.title : 'Untitled chat';
}

/** The loaded chats that match the title search, the Matter filter and Updated, in order. */
export function filterChats(chats: Chat[], f: ChatFilters, now: number): Chat[] {
	const q = f.query.trim().toLowerCase();
	return chats.filter((chat) => {
		if (q && !chatTitle(chat).toLowerCase().includes(q)) return false;
		if (f.matter === NO_MATTER && chat.project_id) return false;
		if (f.matter !== MATTER_ALL && f.matter !== NO_MATTER && chat.project_id !== f.matter)
			return false;
		return updatedWithin(chat.updated_at, f.updated, now);
	});
}

/**
 * What the chat screen says when the chat its address names cannot be opened. The api answers
 * 404 both for a chat that does not exist and for one the caller may not read (it does not reveal
 * which), so the wording covers both; other failures say what went wrong.
 */
export function openChatFailure(error: unknown): string {
	const status = (error as { status?: unknown } | null)?.status;
	if (status === 404) return 'This chat does not exist, or you do not have access to it.';
	if (status === 403) return 'You do not have access to this chat.';
	const message = error instanceof Error && error.message ? error.message : 'unknown error';
	return `Couldn't open this chat: ${message}`;
}

/**
 * The line under the list while older chats are still behind the cursor, or null when the list
 * is complete. It says what was searched, so an empty or short result is not read as final.
 */
export function partialListNote(loaded: number, complete: boolean): string | null {
	if (complete) return null;
	return `Showing the newest ${loaded} chats. Older chats are not loaded yet, so they are not in these results.`;
}

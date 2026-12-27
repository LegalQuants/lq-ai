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
import { get, writable, type Readable } from 'svelte/store';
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
/**
 * The name a matter goes by in lists. The per-user try-it sandbox is stored as a system row
 * (slug `__sandbox__`, a name the api sets); it is always shown as "Try-it sandbox".
 */
export const SANDBOX_DISPLAY_NAME = 'Try-it sandbox';
export function matterDisplayName(p: Pick<Project, 'name' | 'is_sandbox'>): string {
	return p.is_sandbox ? SANDBOX_DISPLAY_NAME : p.name;
}

export function matterIndex(...lists: Project[][]): Map<string, ChatMatterInfo> {
	const out = new Map<string, ChatMatterInfo>();
	for (const list of lists) {
		for (const p of list) {
			out.set(p.id, {
				id: p.id,
				name: matterDisplayName(p),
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
export function filterChats(chats: Chat[], f: ChatFilters, now = Date.now()): Chat[] {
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
/** The account-wide gates the api answers with 403 before any chat is read. */
const ACCOUNT_GATES = new Set(['password_change_required', 'mfa_enrollment_required']);

export function openChatFailure(error: unknown): string {
	const status = (error as { status?: unknown } | null)?.status;
	const code = (error as { code?: unknown } | null)?.code;
	if (status === 404) return 'This chat does not exist, or you do not have access to it.';
	const message = error instanceof Error && error.message ? error.message : 'unknown error';
	// A gate on the account says nothing about this chat: name the gate, not a lost access.
	if (status === 403 && typeof code === 'string' && ACCOUNT_GATES.has(code))
		return `Couldn't open this chat until your account is updated: ${message}`;
	if (status === 403) return 'You do not have access to this chat.';
	return `Couldn't open this chat: ${message}`;
}

/** A confirmed chat whose messages did not load (W046): never shown as an empty conversation. */
export function openThreadFailure(error: unknown): string {
	const message = error instanceof Error && error.message ? error.message : 'unknown error';
	return `Couldn't load this chat's messages: ${message}`;
}

/**
 * The line under the list while older chats are still behind the cursor, or null when the list
 * is complete. The api pages by creation date, newest first, so what is loaded is the most
 * recently created chats, not the most recently updated: a chat created long ago and updated
 * today may be on a page not yet loaded. The line says so, and that search and Updated cover only
 * what is loaded. (A1's `updated_within` on the request is the proper fix.)
 */
export function partialListNote(loaded: number, complete: boolean): string | null {
	if (complete) return null;
	return `Showing the ${loaded} most recently created chats. Older chats are not loaded yet: search and the Updated filter cover only the chats loaded.`;
}

/**
 * The count's noun. While older chats are unloaded the count is of loaded chats only ("500 loaded
 * chats"), so it is never heard as a total.
 */
export function chatCountNoun(status: ChatStatus, complete: boolean): string {
	const base = status === 'archived' ? 'archived chat' : 'chat';
	return complete ? base : `loaded ${base}`;
}

/**
 * Where "New chat" on All chats starts a chat: in the matter the list shows when it is one of the
 * caller's matters and not archived (as "+ New Chat" did on `?project_id=`); otherwise outside any
 * matter. A matter the page could not find among the caller's (refused, unknown, or the matters
 * failed to load) is never a target: the api would refuse it.
 */
export function newChatMatterFor(id: string | null, known: Map<string, ChatMatterInfo>): string | null {
	if (!id) return null;
	const m = known.get(id);
	return m && !m.archived ? id : null;
}

// ---- the list loader -------------------------------------------------------------------------

export type FetchChatPage = (
	status: ChatStatus,
	projectId: string | null,
	cursor: string | undefined
) => Promise<PaginatedChats>;

export interface ChatListState {
	items: Chat[];
	nextCursor: string | null;
	/** What the rows were loaded for. */
	status: ChatStatus;
	matter: string | null;
	firstLoad: boolean;
	loading: boolean;
	loadingMore: boolean;
	error: string | null;
	/** The error is from loading older chats (Retry loads them again), not the first pages. */
	moreFailed: boolean;
	loadedAt: number;
}

export type LoadOutcome = 'loaded' | 'failed' | 'superseded';

function describe(status: ChatStatus): string {
	return status === 'archived' ? 'archived chats' : 'chats';
}
function reason(e: unknown): string {
	return e instanceof Error && e.message ? e.message : 'unknown error';
}

/**
 * All chats' list as a store: the first pages for a status and matter (`load`), then older pages
 * (`loadMore`). Only the latest `load` lands: an earlier one that answers late is dropped, and a
 * `loadMore` started before it neither lands nor leaves "loading older" set. A failed `load`
 * keeps the rows and what they were loaded for, so the page can put its filters back.
 */
export function createChatListLoader(
	fetchPage: FetchChatPage,
	opts: { firstPages?: number; now?: () => number } = {}
): Readable<ChatListState> & {
	load(status: ChatStatus, projectId: string | null): Promise<LoadOutcome>;
	loadMore(): Promise<Chat[] | null>;
	current(): ChatListState;
} {
	const firstPages = opts.firstPages ?? CHATS_FIRST_PAGES;
	const now = opts.now ?? (() => Date.now());
	const state = writable<ChatListState>({
		items: [],
		nextCursor: null,
		status: 'active',
		matter: null,
		firstLoad: true,
		loading: false,
		loadingMore: false,
		error: null,
		moreFailed: false,
		loadedAt: now()
	});
	let request = 0;

	async function load(status: ChatStatus, projectId: string | null): Promise<LoadOutcome> {
		const mine = ++request;
		// A load supersedes any older-pages request: it must not leave "loading older" set.
		state.update((s) => ({ ...s, loading: true, loadingMore: false, moreFailed: false, error: null }));
		try {
			const got = await loadChatPages((c) => fetchPage(status, projectId, c), firstPages);
			if (mine !== request) return 'superseded';
			state.update((s) => ({
				...s,
				items: got.items,
				nextCursor: got.nextCursor,
				status,
				matter: projectId,
				loadedAt: now()
			}));
			return 'loaded';
		} catch (e) {
			if (mine !== request) return 'superseded';
			state.update((s) => ({ ...s, error: `Couldn't load ${describe(status)}: ${reason(e)}` }));
			return 'failed';
		} finally {
			if (mine === request) state.update((s) => ({ ...s, loading: false, firstLoad: false }));
		}
	}

	async function loadMore(): Promise<Chat[] | null> {
		const s0 = get(state);
		if (!s0.nextCursor || s0.loadingMore || s0.loading) return null;
		const mine = request;
		state.update((s) => ({ ...s, loadingMore: true, moreFailed: false, error: null }));
		try {
			const got = await loadChatPages(
				(c) => fetchPage(s0.status, s0.matter, c),
				firstPages,
				s0.nextCursor,
				s0.items.map((c) => c.id)
			);
			if (mine !== request) return null;
			state.update((s) => ({ ...s, items: [...s.items, ...got.items], nextCursor: got.nextCursor }));
			return got.items;
		} catch (e) {
			if (mine !== request) return null;
			state.update((s) => ({
				...s,
				error: `Couldn't load older ${describe(s0.status)}: ${reason(e)}`,
				moreFailed: true
			}));
			return null;
		} finally {
			if (mine === request) state.update((s) => ({ ...s, loadingMore: false }));
		}
	}

	return { subscribe: state.subscribe, load, loadMore, current: () => get(state) };
}

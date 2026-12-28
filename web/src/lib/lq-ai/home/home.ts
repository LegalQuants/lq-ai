/**
 * Home (interface redesign P2.2; boards #03 and #02; C20, C23, C25): pure helpers, so vitest
 * covers Home's decisions without a DOM.
 *
 * What Home loads, and why each list says what it says:
 *
 * - `GET /projects` (active matters, sandbox left out) is not paginated, so the matter list is
 *   complete. The api returns it newest-created first; Home sorts it by when each matter was last
 *   updated and shows the first few, each with its date, under "Recently updated matters".
 * - `GET /chats?limit=5` is one page of the caller's own chats, newest-created first (the api's
 *   order). Home says exactly that ("Chats you started most recently") and shows each chat's
 *   start date, not a "recent activity" it does not know.
 */
import type { Chat, Project } from '../types';
import { matterContents } from '../matters/mattersList';
import { createBoxStart, type BoxStart } from '../chat/boxStart';
import { getCurrentUser } from '../auth/store';
import { stashComposerPrefill } from '../chat/composerPrefill';

/** Matters shown on Home (board #03 draws three cards); "All matters" has the rest. */
export const HOME_MATTERS_SHOWN = 3;
/** Chats asked for on Home: one page, this size. */
export const HOME_CHATS_LIMIT = 5;

/** The date under the greeting, as the boards write it: "Tuesday, 20 October 2026". */
export function homeDateLabel(at: Date): string {
	// Built from two parts: whether en-GB puts a comma after the weekday varies between ICU
	// versions, and the boards always have one.
	const weekday = at.toLocaleDateString('en-GB', { weekday: 'long' });
	const date = at.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
	return `${weekday}, ${date}`;
}

/** The same date as a `<time datetime>` value (local calendar day, `YYYY-MM-DD`). */
export function homeDateValue(at: Date): string {
	const pad = (n: number): string => String(n).padStart(2, '0');
	return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

function updatedAt(m: Pick<Project, 'updated_at'>): number {
	const at = Date.parse(m.updated_at);
	return Number.isNaN(at) ? -Infinity : at;
}

/**
 * The matters Home shows: active, not the try-it sandbox, most recently updated first (ties keep
 * the api's order), at most `limit`. A matter whose date cannot be read goes last.
 */
export function recentlyUpdatedMatters(matters: Project[], limit = HOME_MATTERS_SHOWN): Project[] {
	return matters
		.map((m, i) => ({ m, i }))
		.filter(({ m }) => !m.archived_at && !m.is_sandbox)
		.sort((a, b) => updatedAt(b.m) - updatedAt(a.m) || a.i - b.i)
		.slice(0, limit)
		.map(({ m }) => m);
}

/**
 * The line of counts on a matter card: "2 files · 1 knowledge base · 2 skills", or "Nothing added
 * yet". No chat count: the matter response carries none (see `matterContents`).
 */
export function matterCardContents(m: Project): string {
	const parts = matterContents(m).map((p) => p.label);
	return parts.length > 0 ? parts.join(' · ') : 'Nothing added yet';
}

/**
 * A row's date in full, for screen readers beside the short "21 Oct": "21 October 2026". An
 * unreadable date is an empty string.
 */
export function fullDate(iso: string | null | undefined): string {
	const at = iso ? new Date(iso) : null;
	if (!at || Number.isNaN(at.getTime())) return '';
	return at.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

/**
 * What Home says when its message box could not start a chat. The api's message is kept, as the
 * matter page and the sidebar's New do.
 */
export function homeStartFailure(error: unknown): string {
	const message = error instanceof Error && error.message ? error.message : 'unknown error';
	return `Couldn't start the chat: ${message}`;
}

/** Said when the chat was created but this browser would not hold the text for it. */
export const HOME_STASH_FAILURE =
	'The chat was started, but this browser would not carry your text to it. Copy your text, then open the chat.';

/** The key of Home's start: one at a time, however often Home is left and come back to. */
export const HOME_START_KEY = 'home';

/**
 * Home's message box (board #03, C20), the matter page's mechanism without a matter
 * (`chat/boxStart.ts`): one chat at a time, in no matter, created first, its text left for that
 * chat's id, then opened, unsent. Nothing is sent to a model from Home.
 */
export function createHomeBoxStart(deps: {
	createChat: (projectId: string | null) => Promise<Chat>;
	navigate: (href: string) => Promise<void> | void;
	focusBox: () => void;
	stash?: (chatId: string, text: string) => boolean;
}): BoxStart {
	return createBoxStart({
		key: () => HOME_START_KEY,
		create: () => deps.createChat(null),
		stash: deps.stash ?? ((id, text) => stashComposerPrefill(id, text, getCurrentUser()?.id)),
		navigate: deps.navigate,
		focusBox: deps.focusBox,
		failure: homeStartFailure,
		strandedMessage: HOME_STASH_FAILURE
	});
}

// ---- the getting-started card (C25: dismissible) ----

/** Where hiding the card is remembered, per account, in this browser only. */
export function checklistHiddenKey(userId: string): string {
	return `lq-ai:home:getting-started-hidden:${userId}`;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function localStore(): StorageLike | undefined {
	try {
		return typeof window === 'undefined' ? undefined : window.localStorage;
	} catch {
		return undefined;
	}
}

/** Whether this account hid the card in this browser. Unreadable storage means "not hidden". */
export function readChecklistHidden(
	userId: string | null | undefined,
	storage: StorageLike | undefined = localStore()
): boolean {
	if (!userId || !storage) return false;
	try {
		return storage.getItem(checklistHiddenKey(userId)) === 'true';
	} catch {
		return false;
	}
}

/** Remember that this account hid the card. Returns false when the browser refuses storage. */
export function writeChecklistHidden(
	userId: string | null | undefined,
	storage: StorageLike | undefined = localStore()
): boolean {
	if (!userId || !storage) return false;
	try {
		storage.setItem(checklistHiddenKey(userId), 'true');
		return true;
	} catch {
		return false;
	}
}

export interface ChecklistStep {
	id: string;
	label: string;
	cta: string;
	href: string;
}

/**
 * The five steps, with main's destinations. The Enhance step stays, and points to where Enhance
 * now is: the message box's + menu (F7, committee 13 December 2026). No step count or progress bar
 * is drawn: three of the steps are remembered only in the browser where they were done, so in
 * another browser a count would come out too low.
 */
export const CHECKLIST_STEPS: ChecklistStep[] = [
	{
		id: 'password',
		label: 'Sign in and change your first password',
		cta: 'Change password',
		href: '/lq-ai/change-password'
	},
	{ id: 'skill', label: 'Run a skill on a document', cta: 'Open chats', href: '/lq-ai/chats' },
	{
		id: 'enhance',
		label: 'Try Enhance prompt from the + menu',
		cta: 'Open chats',
		href: '/lq-ai/chats'
	},
	{
		id: 'knowledge',
		label: 'Attach a knowledge base',
		cta: 'Browse knowledge',
		href: '/lq-ai/knowledge'
	},
	{ id: 'saved-skill', label: 'Save a prompt as a skill', cta: 'Create a skill', href: '/lq-ai/skills/new' }
];

/**
 * Whether to draw the card: not hidden by this account, signals read (so it does not flash five
 * open steps and then vanish), and at least one step still open.
 */
export function showChecklist(
	hidden: boolean,
	done: Record<string, boolean> | null
): boolean {
	if (hidden || done === null) return false;
	return CHECKLIST_STEPS.some((s) => !done[s.id]);
}

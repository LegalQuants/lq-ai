/**
 * Home's two lists and its getting-started card as plain objects with stores (P2.2), so what they
 * load, show and remember is tested without a DOM; the components only draw them.
 */
import { get, writable, type Readable } from 'svelte/store';
import type { Chat, PaginatedChats, Project, User } from '../types';
import {
	HOME_CHATS_LIMIT,
	readChecklistHidden,
	recentlyUpdatedMatters,
	writeChecklistHidden
} from './home';

export type SectionState = 'loading' | 'ready' | 'error';

export interface HomeListsState {
	matters: { state: SectionState; items: Project[] };
	chats: { state: SectionState; items: Chat[] };
}

export interface HomeListsApi {
	listProjects: (opts: { archived?: boolean }) => Promise<Project[]>;
	listChats: (opts: { limit?: number }) => Promise<PaginatedChats>;
}

/**
 * The recently updated matters and the chats you started most recently. Both requests start at
 * once and settle on their own: a slow or failed one leaves the other as it is. Matters come from
 * the active list (`GET /projects`, unpaged), picked and ordered by `recentlyUpdatedMatters`;
 * chats are one page of `HOME_CHATS_LIMIT`. After `destroy`, a late answer changes nothing.
 */
export function createHomeLists(api: HomeListsApi) {
	const state = writable<HomeListsState>({
		matters: { state: 'loading', items: [] },
		chats: { state: 'loading', items: [] }
	});
	let alive = true;

	async function loadMatters(): Promise<void> {
		try {
			const all = await api.listProjects({ archived: false });
			if (alive) state.update((s) => ({ ...s, matters: { state: 'ready', items: recentlyUpdatedMatters(all) } }));
		} catch (e) {
			console.error('lq-ai: Home could not load matters', e);
			if (alive) state.update((s) => ({ ...s, matters: { state: 'error', items: [] } }));
		}
	}

	async function loadChats(): Promise<void> {
		try {
			const page = await api.listChats({ limit: HOME_CHATS_LIMIT });
			const items = page.items.slice(0, HOME_CHATS_LIMIT);
			if (alive) state.update((s) => ({ ...s, chats: { state: 'ready', items } }));
		} catch (e) {
			console.error('lq-ai: Home could not load chats', e);
			if (alive) state.update((s) => ({ ...s, chats: { state: 'error', items: [] } }));
		}
	}

	return {
		state: { subscribe: state.subscribe } as Readable<HomeListsState>,
		load: () => Promise.all([loadMatters(), loadChats()]).then(() => undefined),
		destroy: () => {
			alive = false;
		}
	};
}

/** Whether either list is still loading (the region's `aria-busy`). */
export function homeListsBusy(s: HomeListsState): boolean {
	return s.matters.state === 'loading' || s.chats.state === 'loading';
}

export interface ChecklistSignals {
	isPasswordRotated: (user: User | null) => boolean;
	hasRunSkill: (userId: string | undefined) => boolean;
	hasTriedEnhance: (userId: string | undefined) => boolean;
	hasAttachedKnowledge: (userId: string | undefined) => boolean;
	hasSavedSkill: () => Promise<boolean>;
}

/** Each step's signal, by step id (`CHECKLIST_STEPS`). */
export async function readChecklistDone(
	user: User | null,
	signals: ChecklistSignals
): Promise<Record<string, boolean>> {
	const savedSkill = await signals.hasSavedSkill();
	return {
		password: signals.isPasswordRotated(user),
		skill: signals.hasRunSkill(user?.id),
		enhance: signals.hasTriedEnhance(user?.id),
		knowledge: signals.hasAttachedKnowledge(user?.id),
		'saved-skill': savedSkill
	};
}

export interface ChecklistState {
	/** Each step done or not; null until the signals are read (the card is not drawn yet). */
	done: Record<string, boolean> | null;
	hidden: boolean;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * The getting-started card's state: hidden if this account hid it in this browser, steps unknown
 * until `load` reads the signals. `hide` remembers it and then calls `onHidden`, which moves focus
 * (the card that had it is gone).
 */
export function createChecklist(deps: {
	userId: string | null;
	read: () => Promise<Record<string, boolean>>;
	onHidden: () => void;
	storage?: StorageLike;
}) {
	const state = writable<ChecklistState>({
		done: null,
		hidden: readChecklistHidden(deps.userId, deps.storage)
	});
	return {
		state: { subscribe: state.subscribe } as Readable<ChecklistState>,
		load: async (): Promise<void> => {
			const done = await deps.read();
			state.update((s) => ({ ...s, done }));
		},
		hide: (): void => {
			writeChecklistHidden(deps.userId, deps.storage);
			state.set({ ...get(state), hidden: true });
			deps.onHidden();
		}
	};
}

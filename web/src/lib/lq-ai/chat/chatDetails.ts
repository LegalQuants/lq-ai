/**
 * The chat's header and its "Chat details" right sidebar (interface redesign P2.1b; C9, C13, C18;
 * board #05). Pure: no Svelte, no network.
 *
 * `ChatPanel` publishes the header ("matter / title", with the rename control) and the sidebar's
 * content through `publishShellContext`; `ChatDetailsPanel` draws the sections. These functions
 * decide what those say.
 */
import type { ModelEntry } from '../api/models';
import type { Message, Project } from '../types';
import type { PageHeaderContent } from '../rightSidebar';
import { tierDescriptionFor } from './tierDescriptions';

/** The rename form's id; the header's rename control points at it. */
export const CHAT_RENAME_FORM_ID = 'lq-ai-chat-rename';
/** The most characters a chat title may have (`ChatUpdate.title`, backend-openapi.yaml). */
export const CHAT_TITLE_MAX = 200;

export interface ChatHeaderInput {
	title: string | null | undefined;
	/** The chat's matter, or null outside a matter. */
	projectId: string | null | undefined;
	/** The matter's name, when the matters list has it. */
	projectName: string | null | undefined;
	/** Whether the rename form is showing. */
	renaming: boolean;
	onRename: () => void;
}

export function matterHref(projectId: string): string {
	return `/lq-ai/matters/${encodeURIComponent(projectId)}`;
}

/**
 * The chat's page header: "matter / title" as the board draws it (C18), the matter's name a link
 * to the matter, then the control that renames the chat. Outside a matter, the title alone.
 */
export function chatHeader(input: ChatHeaderInput): PageHeaderContent {
	const header: PageHeaderContent = {
		title: input.title || 'Untitled chat',
		titleAction: {
			label: 'Rename this chat',
			onSelect: input.onRename,
			// Points at the form only while it is in the page (no reference to a missing id).
			controls: input.renaming ? CHAT_RENAME_FORM_ID : undefined,
			expanded: input.renaming,
			testId: 'lq-ai-chat-rename-toggle'
		}
	};
	if (input.projectId) {
		header.breadcrumb = [
			{ label: input.projectName || 'Matter', href: matterHref(input.projectId) }
		];
	}
	return header;
}

/** Why a new title cannot be saved, or null when it can. */
export function chatTitleError(title: string): string | null {
	const trimmed = title.trim();
	if (!trimmed) return 'A chat needs a title.';
	if (trimmed.length > CHAT_TITLE_MAX) return `A title has at most ${CHAT_TITLE_MAX} characters.`;
	return null;
}

/**
 * The share of the "Model and data" section that must be on screen before it counts as seen. Not
 * the whole of it (1): a sub-pixel rounding at the sidebar's edge would then never count.
 */
export const MODEL_DATA_VISIBLE_RATIO = 0.95;

/**
 * Whether an IntersectionObserver entry for "Model and data" says it is on screen: intersecting,
 * and nearly all of it inside the sidebar's scroll area and the window.
 */
export function modelDataSectionVisible(
	entry: Pick<IntersectionObserverEntry, 'isIntersecting' | 'intersectionRatio'> | null | undefined
): boolean {
	return !!entry && entry.isIntersecting && entry.intersectionRatio >= MODEL_DATA_VISIBLE_RATIO;
}

/**
 * Whether "Model and data" is on screen. The sidebar's state must allow it (a chat is open, the
 * sidebar is open as a column, not a phone sheet, no shell overlay such as the notification list
 * covers it, the receipts are not open above it), AND the section itself must have been measured
 * as visible (`sectionVisible`, from an IntersectionObserver in the sidebar; false before the first
 * measurement and where there is no observer). While it is, the model button leaves out where the
 * model resolves and the provider and tier line under the box is not drawn, since the section
 * shows both; otherwise they stay where they were (ADR 0011).
 */
export function chatDetailsInView(state: {
	hasChat: boolean;
	open: boolean;
	narrow: boolean;
	overlay: boolean;
	receiptsOpen: boolean;
	sectionVisible: boolean;
}): boolean {
	return (
		state.hasChat &&
		state.open &&
		!state.narrow &&
		!state.overlay &&
		!state.receiptsOpen &&
		state.sectionVisible
	);
}

/** The New harness entry as the picker has it (ADR 0038 D1), with its route's tier. */
export interface HarnessChoice {
	label: string;
	resolves: string | null;
	disabledReason: string | null;
	/** The tier the pinned route resolves to (`routed_tier`); null or absent when not reported. */
	tier?: number | null;
}

/** One row of "Model and data": a name, a value, and an optional second line. */
export interface ModelDataRow {
	id: 'model' | 'status' | 'tier' | 'where' | 'last-answer';
	label: string;
	value: string;
	/** The second line under the value (where the model resolves), or null. */
	detail: string | null;
	/** The tier dot, drawn in the governance colour, beside a tier. */
	tierMark: boolean;
}

/** "→ provider/model (+2 fallbacks)", as the model list writes it (ADR 0011). */
export function aliasTarget(entry: Pick<ModelEntry, 'lq_ai_resolves_to' | 'lq_ai_fallback_count'>): string | null {
	if (!entry.lq_ai_resolves_to) return null;
	const fb = entry.lq_ai_fallback_count ?? 0;
	const hint = fb > 0 ? ` (+${fb} fallback${fb === 1 ? '' : 's'})` : '';
	return `→ ${entry.lq_ai_resolves_to}${hint}`;
}

/** Where a tier runs, in the tier table's own words ("On-prem / air-gapped"). */
export function whereItRuns(tier: number | null | undefined): string | null {
	const description = tierDescriptionFor(tier as 1 | 2 | 3 | 4 | 5 | null | undefined);
	if (!description) return null;
	const at = description.label.indexOf(' — ');
	return at === -1 ? description.label : description.label.slice(at + 3);
}

/** The latest answer's routed provider and tier, as the footer under the box read them. */
export function lastAnswerRouting(messages: Pick<Message, 'role' | 'routed_provider' | 'routed_inference_tier'>[]): {
	provider: string | null;
	tier: number | null;
} {
	const last = [...messages].reverse().find((m) => m.role === 'assistant');
	return { provider: last?.routed_provider ?? null, tier: last?.routed_inference_tier ?? null };
}

/** What an alias's fallbacks mean for the Tier and Where it runs rows, which describe the primary. */
export const FALLBACK_NOTE = 'Fallbacks may run at another tier or elsewhere.';

/**
 * "Model and data" (C13): the chosen model and where it resolves, its tier and where that tier
 * runs, then where the latest answer actually went (the fact the footer under the box showed).
 * With New harness chosen, the run's pinned route and the tier the server reports for that route
 * (`routed_tier`), "not reported" when it gives none. When the chosen model is not in the model
 * list (the list failed, or the remembered id is gone), the id that will be sent, marked so; with
 * no id at all, the server's default. No "audit on": nothing reports audit health (DE-257).
 */
export function modelAndDataRows(input: {
	model: ModelEntry | null;
	/** The id Send will use (`currentModelId`), even when the model list does not have it. */
	modelId?: string | null;
	harness: HarnessChoice | null;
	lastAnswer: { provider: string | null; tier: number | null };
}): ModelDataRow[] {
	const rows: ModelDataRow[] = [];
	const tierRows = (tier: number | null, note: string | null) => {
		rows.push({
			id: 'tier',
			label: 'Tier',
			value: tier ? `Tier ${tier}` : 'not reported',
			detail: note,
			tierMark: !!tier
		});
		rows.push({
			id: 'where',
			label: 'Where it runs',
			value: whereItRuns(tier) ?? 'not reported',
			detail: null,
			tierMark: false
		});
	};
	if (input.harness) {
		rows.push({
			id: 'model',
			label: 'Model',
			value: `${input.harness.label} (experimental)`,
			detail: input.harness.resolves ? `→ ${input.harness.resolves}` : null,
			tierMark: false
		});
		if (input.harness.disabledReason) {
			rows.push({
				id: 'status',
				label: 'Status',
				value: input.harness.disabledReason,
				detail: null,
				tierMark: false
			});
		}
		tierRows(input.harness.tier ?? null, null);
	} else if (input.model) {
		rows.push({
			id: 'model',
			label: 'Model',
			value: input.model.id,
			detail: aliasTarget(input.model),
			tierMark: false
		});
		const tier = input.model.routed_inference_tier ?? null;
		if (tier) {
			tierRows(tier, (input.model.lq_ai_fallback_count ?? 0) > 0 ? FALLBACK_NOTE : null);
		}
	} else if (input.modelId) {
		rows.push({
			id: 'model',
			label: 'Model',
			value: input.modelId,
			detail: 'Not in the model list',
			tierMark: false
		});
	} else {
		rows.push({
			id: 'model',
			label: 'Model',
			value: "The server's default",
			detail: 'No model list to choose from',
			tierMark: false
		});
	}
	const { provider, tier } = input.lastAnswer;
	rows.push({
		id: 'last-answer',
		label: 'Last answer',
		value:
			provider || tier
				? `${provider ?? 'no provider'} · ${tier ? `Tier ${tier}` : 'tier not recorded'}`
				: 'No answer yet',
		detail: null,
		tierMark: false
	});
	return rows;
}

/** The matter's tier floor, worded as the matter page words it ("Tier 2 or stronger"). */
export function matterTierFloorLabel(tier: number | null | undefined): string | null {
	if (tier == null) return null;
	return tier === 1 ? 'Tier 1 only' : `Tier ${tier} or stronger`;
}

/**
 * The matter's knowledge bases, read one by one (the project row carries only ids). A read that
 * fails is counted, not dropped: `GET /knowledge-bases/{id}` answers only the base's owner, so in a
 * shared matter another member's base cannot be opened, but it is still attached.
 */
export async function readMatterKnowledge<T>(
	ids: string[],
	get: (id: string) => Promise<T>
): Promise<{ found: T[]; unreadable: number }> {
	const results = await Promise.all(ids.map((id) => get(id).catch(() => null)));
	const found = results.filter((kb): kb is Awaited<T> => kb !== null) as T[];
	return { found, unreadable: ids.length - found.length };
}

/** The ids' key: the panel reads again only when it changes, not on every republish. */
export function knowledgeKey(ids: string[] | null | undefined): string {
	return (ids ?? []).join(',');
}

/**
 * Reads the matter's knowledge bases when, and only when, the attached ids change: the file
 * ingestion poll republishes the sidebar's props every tick. An older read that finishes after a
 * newer one started is ignored.
 */
export function createKnowledgeReader<T>(
	get: (id: string) => Promise<T>,
	update: (result: { found: T[]; unreadable: number; attached: number; loading: boolean }) => void
) {
	let key: string | null = null;
	let generation = 0;
	let stopped = false;
	return {
		request(ids: string[] | null | undefined): void {
			const list = ids ?? [];
			const next = knowledgeKey(list);
			if (next === key) return;
			const request = ++generation;
			key = next;
			if (!list.length) {
				update({ found: [], unreadable: 0, attached: 0, loading: false });
				return;
			}
			update({ found: [], unreadable: 0, attached: list.length, loading: true });
			void readMatterKnowledge(list, get).then((result) => {
				if (stopped || request !== generation) return;
				update({ ...result, attached: list.length, loading: false });
			});
		},
		stop(): void {
			stopped = true;
		}
	};
}

/**
 * What the Knowledge section says besides the bases it could open: "none" only when no id is
 * attached; otherwise how many are attached that cannot be opened here.
 */
export function knowledgeNote(attached: number, readable: number, loading: boolean): string | null {
	if (attached === 0) return 'No knowledge base is attached to this matter.';
	if (loading) return 'Loading…';
	const hidden = attached - readable;
	if (hidden <= 0) return null;
	const bases = (n: number) => `${n} knowledge base${n === 1 ? '' : 's'}`;
	if (readable === 0) {
		return `${bases(attached)} ${attached === 1 ? 'is' : 'are'} attached to this matter. You cannot open ${attached === 1 ? 'it' : 'them'} here.`;
	}
	return `${hidden} more ${hidden === 1 ? 'is' : 'are'} attached that you cannot open here.`;
}

/** A chat list with the titles the chats store now has (a chat renamed from the header). */
export function withLiveTitles<C extends { id: string; title?: string | null }>(
	chats: C[],
	live: { id: string; title?: string | null }[]
): C[] {
	return chats.map((chat) => {
		const now = live.find((c) => c.id === chat.id);
		return now ? { ...chat, title: now.title } : chat;
	});
}

/** What the rename form needs from the page. */
export interface ChatRenameHost {
	/** The chat open now, or null. */
	activeChat: () => { id: string; title?: string | null } | null;
	/** PATCH the title; resolves with the saved chat. */
	patch: (id: string, title: string) => Promise<{ title?: string | null }>;
	/** The chat's title was saved (update the stores). */
	saved: (id: string, title: string) => void;
	/** Put focus back on the header's rename control. */
	focusOpener: () => void;
	/** Put focus in the form's field. */
	focusField: () => void;
	/** Something changed that the page must draw. */
	changed: (state: ChatRenameState) => void;
}

export interface ChatRenameState {
	open: boolean;
	/** The chat the form is for; a different open chat closes it. */
	chatId: string | null;
	draft: string;
	error: string | null;
	/** True when the error is the field's own (empty, too long), so the field is marked invalid. */
	invalid: boolean;
	saving: boolean;
}

/**
 * The rename form's behaviour (C18), apart from the page so it can be tested. It belongs to one
 * chat: switching chats closes it without moving focus, and a save that finishes after a switch
 * updates the renamed chat's title but neither reopens nor focuses anything in the new chat.
 */
export function createChatRename(host: ChatRenameHost) {
	// A later edit (even in the same chat) owns its own draft, focus and errors.
	let revision = 0;
	let state: ChatRenameState = {
		open: false,
		chatId: null,
		draft: '',
		error: null,
		invalid: false,
		saving: false
	};
	const set = (next: Partial<ChatRenameState>) => {
		state = { ...state, ...next };
		host.changed(state);
	};
	const current = () => host.activeChat()?.id ?? null;
	return {
		get state() {
			return state;
		},
		open() {
			const chat = host.activeChat();
			if (!chat) return;
			revision++;
			set({ open: true, chatId: chat.id, draft: chat.title ?? '', error: null, invalid: false });
			host.focusField();
		},
		toggle() {
			if (state.open) this.close();
			else this.open();
		},
		/** Closes the form; focus returns to the header's control only for the chat still open. */
		close() {
			const mine = state.chatId !== null && state.chatId === current();
			set({ open: false, error: null, invalid: false });
			if (mine) host.focusOpener();
		},
		/** The open chat changed: close without moving focus. */
		chatChanged(id: string | null) {
			if (state.open && state.chatId !== id) set({ open: false, error: null, invalid: false });
		},
		input(draft: string) {
			revision++;
			set({ draft, error: null, invalid: false });
		},
		keydown(event: { key: string; preventDefault(): void }) {
			if (event.key !== 'Escape') return;
			event.preventDefault();
			this.close();
		},
		async save() {
			const id = state.chatId;
			if (!state.open || !id || state.saving) return;
			const error = chatTitleError(state.draft);
			if (error) {
				set({ error, invalid: true });
				host.focusField();
				return;
			}
			const title = state.draft.trim();
			const chat = host.activeChat();
			if (chat?.id === id && title === (chat.title ?? '')) {
				this.close();
				return;
			}
			const submitted = revision;
			const stillEditing = () =>
				state.open && submitted === revision && state.chatId === id && current() === id;
			set({ saving: true, error: null, invalid: false });
			try {
				const saved = await host.patch(id, title);
				host.saved(id, saved.title ?? title);
				if (stillEditing()) this.close();
			} catch (e) {
				if (stillEditing()) {
					set({ error: e instanceof Error ? e.message : 'The chat could not be renamed.', invalid: false });
				}
			} finally {
				set({ saving: false });
			}
		}
	};
}

/** Explicit and sticky skills take precedence over conditional matter inheritance. */
export function chatSkillGroups(
	project: Pick<Project, 'attached_skill_names'> | null,
	attached: string[],
	sticky: string[] = []
) {
	const explicit = new Set(attached);
	const persisted = new Set(sticky);
	return {
		thisMessage: [...explicit],
		fromChat: [...persisted].filter((name) => !explicit.has(name)),
		fromMatter: [...new Set(project?.attached_skill_names ?? [])].filter(
			(name) => !explicit.has(name) && !persisted.has(name)
		)
	};
}

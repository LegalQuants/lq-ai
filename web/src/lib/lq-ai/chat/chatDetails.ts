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
			controls: CHAT_RENAME_FORM_ID,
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
 * Whether "Model and data" is in view: the chat's sidebar is open as a column (not a phone sheet,
 * which starts closed), no shell overlay (the notification list) covers it, and the receipts are
 * not open above it (they push it below the fold at 900 px). While it is, the model button leaves
 * out where the model resolves and the provider and tier line under the box is not drawn, since
 * the sidebar shows both; otherwise they stay where they were (ADR 0011). A very long matter
 * description can still push it down the open column, where it is a scroll away.
 */
export function chatDetailsInView(state: {
	hasChat: boolean;
	open: boolean;
	narrow: boolean;
	overlay: boolean;
	receiptsOpen: boolean;
}): boolean {
	return state.hasChat && state.open && !state.narrow && !state.overlay && !state.receiptsOpen;
}

/** The New harness entry as the picker has it (ADR 0038 D1). */
export interface HarnessChoice {
	label: string;
	resolves: string | null;
	disabledReason: string | null;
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

/**
 * "Model and data" (C13): the chosen model and where it resolves, its tier and where that tier
 * runs, then where the latest answer actually went (the fact the footer under the box showed).
 * With New harness chosen, the run's pinned route; a run's tier is not known before it runs.
 * No "audit on": nothing reports audit health to the web (DE-257).
 */
export function modelAndDataRows(input: {
	model: ModelEntry | null;
	harness: HarnessChoice | null;
	lastAnswer: { provider: string | null; tier: number | null };
}): ModelDataRow[] {
	const rows: ModelDataRow[] = [];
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
			rows.push({ id: 'tier', label: 'Tier', value: `Tier ${tier}`, detail: null, tierMark: true });
			const where = whereItRuns(tier);
			if (where) {
				rows.push({ id: 'where', label: 'Where it runs', value: where, detail: null, tierMark: false });
			}
		}
	} else {
		rows.push({ id: 'model', label: 'Model', value: 'No model chosen', detail: null, tierMark: false });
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

/** The Skills section's lists (C9): the matter's skills and this message's, each once. */
export function chatSkillGroups(
	project: Pick<Project, 'attached_skill_names'> | null,
	attached: string[]
): { fromMatter: string[]; thisMessage: string[] } {
	const fromMatter = project?.attached_skill_names ?? [];
	return { fromMatter, thisMessage: attached.filter((name) => !fromMatter.includes(name)) };
}

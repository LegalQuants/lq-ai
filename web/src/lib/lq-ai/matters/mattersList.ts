/**
 * All matters (interface redesign P2.3; board #06; C24, C41, C42): pure helpers, so vitest covers
 * them without a DOM.
 *
 * The page loads `GET /projects` as before: active matters, or with Status set to Archived the
 * archived ones (`archived=true`, which returns archived matters only). That list is not paginated,
 * so Search, Access, Privileged and Updated filter it on the client and the count is exact. When
 * the api's list filters land (A1: `share_scope`, `privileged`, `updated_within`), each of these
 * can move to the request unchanged.
 */
import type { Project } from '../types';
import { UPDATED_ANY, updatedWithin } from '../lists/updated';

/**
 * The matter's page and its tier floor as Chat details writes them ("Tier N or stronger", or
 * "Tier 1 only"; a lower tier number is stronger, PRD §1.5.2): one wording on every matter surface.
 */
export { matterHref, matterTierFloorLabel as tierFloorLabel } from '../chat/chatDetails';

/** Filter value meaning "any access": empty, never a share scope. */
export const ACCESS_ALL = '';
export type MatterAccess = 'personal' | 'members' | 'org';

/** The Access filter's options, in the order the api documents the scopes. */
export const ACCESS_OPTIONS: { value: string; label: string }[] = [
	{ value: ACCESS_ALL, label: 'All' },
	{ value: 'personal', label: 'Personal' },
	{ value: 'members', label: 'Members' },
	{ value: 'org', label: 'Firm-wide' }
];

/** Filter value meaning "privileged or not": empty, never one of the two answers. */
export const PRIVILEGED_ANY = '';
export const PRIVILEGED_OPTIONS: { value: string; label: string }[] = [
	{ value: PRIVILEGED_ANY, label: 'Any' },
	{ value: 'yes', label: 'Privileged' },
	{ value: 'no', label: 'Not privileged' }
];

export type MatterStatus = 'active' | 'archived';
export const STATUS_OPTIONS: { value: MatterStatus; label: string }[] = [
	{ value: 'active', label: 'Active' },
	{ value: 'archived', label: 'Archived' }
];

export function statusFrom(value: string): MatterStatus {
	return value === 'archived' ? 'archived' : 'active';
}

export interface MatterFilters {
	query: string;
	access: string;
	privileged: string;
	updated: string;
}

/**
 * The matters that match the search and the client-side filters, in the order loaded. Search
 * looks at the name, the description and the slug, ignoring case. A matter whose response has no
 * share scope matches only "All", never a particular scope.
 */
export function filterMatters(matters: Project[], f: MatterFilters, now = Date.now()): Project[] {
	const q = f.query.trim().toLowerCase();
	return matters.filter((m) => {
		if (q) {
			const hay = `${m.name}\n${m.description ?? ''}\n${m.slug}`.toLowerCase();
			if (!hay.includes(q)) return false;
		}
		if (f.access !== ACCESS_ALL && m.share_scope !== f.access) return false;
		if (f.privileged === 'yes' && !m.privileged) return false;
		if (f.privileged === 'no' && m.privileged) return false;
		return updatedWithin(m.updated_at, f.updated, now);
	});
}

/** Whether any filter or the search narrows the list. */
export function mattersFiltered(f: MatterFilters): boolean {
	return (
		f.query.trim() !== '' ||
		f.access !== ACCESS_ALL ||
		f.privileged !== PRIVILEGED_ANY ||
		f.updated !== UPDATED_ANY
	);
}


/**
 * What the matter page says when the matter cannot be loaded. The api answers 404 both for a
 * matter that does not exist and for one the caller may not read, so the wording covers both.
 */
export function openMatterFailure(error: unknown): string {
	const status = (error as { status?: unknown } | null)?.status;
	if (status === 404) return 'This matter does not exist, or you do not have access to it.';
	if (status === 403) return 'You do not have access to this matter.';
	const message = error instanceof Error && error.message ? error.message : 'unknown error';
	return `Couldn't load this matter: ${message}`;
}

export type MatterAction = 'start' | 'edit' | 'archive';
const ACTION_WORDS: Record<MatterAction, string> = {
	start: 'start a chat in it',
	edit: 'edit its details',
	archive: 'archive it'
};
const ACTION_FAILED: Record<MatterAction, string> = {
	start: "Couldn't start the chat",
	edit: "Couldn't save the details",
	archive: "Couldn't archive this matter"
};

/**
 * What a failed start, edit or archive says. The api refuses a caller with read access to a
 * matter with a 404 (it does not reveal more) or a 403; when the matter's own response says the
 * caller can only read, the refusal says that instead of "not found". Other failures keep the
 * api's message (a contributor's edit of privilege or tier gets the api's lead-only wording).
 */
export function matterActionFailure(
	error: unknown,
	action: MatterAction,
	callerAccess: Project['caller_access']
): string {
	const status = (error as { status?: unknown } | null)?.status;
	if (callerAccess === 'read' && (status === 403 || status === 404))
		return `You have read-only access to this matter, so you cannot ${ACTION_WORDS[action]}.`;
	const message = error instanceof Error && error.message ? error.message : 'unknown error';
	return `${ACTION_FAILED[action]}: ${message}`;
}

/**
 * The chip in the matter page's message box (board #07): what every new chat in the matter
 * starts with, "2 skills and 1 knowledge base from the matter", or null when there is nothing.
 */
export function matterBoxChip(m: Project): string | null {
	const skills = m.attached_skill_names?.length ?? 0;
	const kbs = m.attached_knowledge_base_ids?.length ?? 0;
	const parts = [
		skills > 0 ? plural(skills, 'skill', 'skills') : null,
		kbs > 0 ? plural(kbs, 'knowledge base', 'knowledge bases') : null
	].filter((p): p is string => p !== null);
	return parts.length > 0 ? `${parts.join(' and ')} from the matter` : null;
}

/** The message box's prompt: a privileged matter says so (board #08). */
export function matterBoxPlaceholder(m: Pick<Project, 'privileged'>): string {
	return m.privileged ? 'Start a privileged chat in this matter…' : 'Start a chat in this matter…';
}

/**
 * Which models can answer in the matter, when it has a tier floor (board #08): "Only models at
 * Tier 2 or stronger can answer here." Null without a floor.
 */
export function matterTierNote(tier: number | null | undefined): string | null {
	if (tier == null) return null;
	if (tier === 1) return 'Only Tier 1 models can answer here.';
	return `Only models at Tier ${tier} or stronger can answer here.`;
}

function plural(n: number, one: string, many: string): string {
	return `${n} ${n === 1 ? one : many}`;
}

/**
 * The Contents cell (C41): one pill per kind, in a fixed order, counts only, kinds with none left
 * out. Chats are not counted: the matter response has no chat count, and the unfiltered chat list
 * holds only the caller's own chats, so counting from it would undercount a shared matter.
 */
export function matterContents(m: Project): { key: string; label: string }[] {
	const out: { key: string; label: string }[] = [];
	const files = m.attached_file_ids?.length ?? 0;
	const kbs = m.attached_knowledge_base_ids?.length ?? 0;
	const skills = m.attached_skill_names?.length ?? 0;
	if (files > 0) out.push({ key: 'files', label: plural(files, 'file', 'files') });
	if (kbs > 0) out.push({ key: 'kbs', label: plural(kbs, 'knowledge base', 'knowledge bases') });
	if (skills > 0) out.push({ key: 'skills', label: plural(skills, 'skill', 'skills') });
	return out;
}

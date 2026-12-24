/**
 * The Skills list under Customise (interface-redesign P2.4b; board #09; C44,
 * C45, C46): pure helpers, so vitest covers them without a DOM.
 *
 * The page loads what it loaded before the redesign: the built-ins
 * (`GET /skills?scope=builtin`), the skills the caller can edit
 * (`GET /user-skills?scope=all`), the resolved active scope per slug and the
 * caller's recents; and, new with the redesign, the caller's matters
 * (`GET /projects`, once per visit) for "Used in". These helpers merge them
 * into one list of rows, and do
 * the searching, filtering and sorting on the client, because every row is
 * already loaded (no server-side filter exists for type, tag or "used in").
 *
 * A built-in and the caller's own skill can share a slug (the caller's one
 * shadows the built-in, ADR 0012). Rows are therefore keyed by kind and id,
 * never by slug alone.
 */

import type { Project, SkillSummary, UserSkill } from '../types';
import { FORMAT_ALL, FORMAT_PROSE, matchesFormat, normalizeFormat } from './builtinsBrowser';

export type SkillRowKind = 'builtin' | 'user';

/** One row of the Skills list: a built-in or a skill the caller can edit. */
export interface SkillListRow {
	/** Unique across the list: `builtin:<slug>` or `user:<id>`. */
	key: string;
	kind: SkillRowKind;
	slug: string;
	title: string;
	description: string;
	version: string;
	tags: string[];
	/** Normalised output format ("prose" when none is declared). */
	format: string;
	scope: 'builtin' | 'user' | 'team';
	/** The owning team's name for a team skill (or "unknown"); null otherwise. */
	teamName: string | null;
	/** Last edit, for the caller's own skills; null for built-ins. */
	updatedAt: string | null;
	/** The `user_skills` row id (Edit and Archive use it); null for built-ins. */
	userSkillId: string | null;
	/**
	 * The scope of the version that overrides this row
	 * ('user' or 'team'), or null when the built-in is the active one.
	 */
	overriddenBy: 'user' | 'team' | null;
	/** For the caller's own skill: whether it sits on a built-in's slug. */
	shadowsBuiltin: boolean;
	/** Only the resolved record can use links and actions addressed by slug. */
	active: boolean;
}

/** Filter value meaning "every type". */
export const TYPE_ALL = 'all';
export const TYPE_BUILTIN = 'builtin';
/** The caller's own skills: personal, and team skills they administer. */
export const TYPE_MINE = 'mine';
/**
 * Filter value meaning "any tag": the empty string, which no tag can be
 * (tags are trimmed and non-empty; blank ones are left out of the options),
 * so a skill tagged "any" or "all" cannot collide with it.
 */
export const TAG_ANY = '';
/** Filter value meaning "any matter or none": empty, never a matter id. */
export const USED_IN_ANY = '';

function userSkillFormat(row: UserSkill): string | undefined {
	const v = row.frontmatter_extra?.['output_format'];
	return typeof v === 'string' ? v : undefined;
}

/**
 * Merge the loaded lists into one list of rows (unsorted).
 *
 * `activeScopes` maps a slug to the scope that resolves for the caller
 * (`GET /skills`); a built-in whose slug resolves to 'user' or 'team' is
 * overridden. `teamNames` maps a team id to its name.
 */
export function buildSkillRows(
	builtins: SkillSummary[],
	mine: UserSkill[],
	activeScopes: Map<string, string>,
	teamNames: Map<string, string>,
	activeTeam: { slug: string; id: string } | null = null
): SkillListRow[] {
	const builtinSlugs = new Set(builtins.map((b) => b.name));
	const builtinRows: SkillListRow[] = builtins.map((b) => {
		const active = activeScopes.get(b.name);
		return {
			key: `builtin:${b.name}`,
			kind: 'builtin',
			slug: b.name,
			title: b.title ?? b.name,
			description: b.description ?? '',
			version: b.version,
			tags: b.tags ?? [],
			format: normalizeFormat(b.output_format),
			scope: 'builtin',
			teamName: null,
			updatedAt: null,
			userSkillId: null,
			overriddenBy: active === 'user' || active === 'team' ? active : null,
			active: active === 'builtin',
			shadowsBuiltin: false
		};
	});
	const userRows: SkillListRow[] = mine.map((r) => ({
		key: `user:${r.id}`,
		kind: 'user',
		slug: r.slug,
		title: r.display_name,
		description: r.description ?? '',
		version: r.version,
		tags: r.tags ?? [],
		format: normalizeFormat(userSkillFormat(r)),
		scope: r.scope,
		teamName:
			r.scope === 'team'
				? r.owner_team_id
					? (teamNames.get(r.owner_team_id) ?? 'unknown')
					: 'unknown'
				: null,
		updatedAt: r.updated_at,
		userSkillId: r.id,
		active:
			activeScopes.get(r.slug) === r.scope &&
			(r.scope === 'user' || (activeTeam?.slug === r.slug && r.id === activeTeam.id)),
		overriddenBy:
			r.scope === 'team' && activeScopes.get(r.slug) === 'user'
				? 'user'
				: r.scope === 'team' && activeTeam?.slug === r.slug && r.id !== activeTeam.id
					? 'team'
					: null,
		shadowsBuiltin: builtinSlugs.has(r.slug)
	}));
	return [...userRows, ...builtinRows];
}

/** Whether a row opens a page of its own (an overridden built-in does not). */
export function rowHasPage(row: SkillListRow): boolean {
	return row.active;
}

/** The skill page's address for a row's slug (it resolves user > team > built-in). */
export function skillPageHref(row: Pick<SkillListRow, 'slug'>): string {
	return `/lq-ai/skills/${encodeURIComponent(row.slug)}`;
}

/** "Personal", "Team · <name>" or "Built-in": who the skill belongs to. */
export function scopeLabel(row: SkillListRow): string {
	if (row.scope === 'builtin') return 'Built-in';
	if (row.scope === 'team') return `Team · ${row.teamName ?? 'unknown'}`;
	return 'Personal';
}

/** A format's label: "Prose", "Tabular" for table, else the word capitalised. */
export function formatLabel(format: string): string {
	if (format === FORMAT_ALL) return 'All';
	if (format === FORMAT_PROSE) return 'Prose';
	if (format === 'table') return 'Tabular';
	return format.charAt(0).toUpperCase() + format.slice(1);
}

/** The subtitle: "nda-review · v1.0.1 · built-in" (#09, #10). */
export function skillMetaLine(row: SkillListRow): string {
	const version = row.version ? ` · v${row.version}` : '';
	const scope =
		row.scope === 'builtin'
			? 'built-in'
			: row.scope === 'team'
				? `team · ${row.teamName ?? 'unknown'}`
				: 'personal';
	return `${row.slug}${version} · ${scope}`;
}

export function matchesType(row: SkillListRow, type: string): boolean {
	if (type === TYPE_BUILTIN) return row.kind === 'builtin';
	if (type === TYPE_MINE) return row.kind === 'user';
	return true;
}

export function matchesTag(row: SkillListRow, tag: string): boolean {
	return tag === TAG_ANY || row.tags.includes(tag);
}

/** Case-insensitive match on the name, slug, description or a tag. */
export function matchesSearch(row: SkillListRow, query: string): boolean {
	const q = query.trim().toLowerCase();
	if (q === '') return true;
	return [row.title, row.slug, row.description, ...row.tags].some((s) =>
		s.toLowerCase().includes(q)
	);
}

/** A matter a skill is attached to. */
export interface SkillMatter {
	id: string;
	name: string;
}

/**
 * The matters each slug is attached to, from one `GET /projects` response
 * (which already excludes archived and sandbox matters). A skill attached
 * to a matter is attached by slug, so a slug's matters apply to every row
 * with that slug.
 */
export function mattersBySlug(projects: Project[]): Map<string, SkillMatter[]> {
	const out = new Map<string, SkillMatter[]>();
	for (const p of projects) {
		for (const slug of p.attached_skill_names ?? []) {
			const list = out.get(slug) ?? [];
			if (!list.some((m) => m.id === p.id)) list.push({ id: p.id, name: p.name });
			out.set(slug, list);
		}
	}
	return out;
}

export function matchesUsedIn(
	row: SkillListRow,
	usedIn: string,
	matters: Map<string, SkillMatter[]>
): boolean {
	if (usedIn === USED_IN_ANY) return true;
	return (matters.get(row.slug) ?? []).some((m) => m.id === usedIn);
}

export interface SkillListFilters {
	query: string;
	type: string;
	tag: string;
	format: string;
	usedIn: string;
}

export function filterSkillRows(
	rows: SkillListRow[],
	f: SkillListFilters,
	matters: Map<string, SkillMatter[]> = new Map()
): SkillListRow[] {
	return rows.filter(
		(r) =>
			matchesSearch(r, f.query) &&
			matchesType(r, f.type) &&
			matchesTag(r, f.tag) &&
			matchesFormat(r.format, f.format) &&
			matchesUsedIn(r, f.usedIn, matters)
	);
}

/** The Tag filter's options: "Any" first, then each tag once, A–Z. */
export function tagOptions(rows: SkillListRow[]): { value: string; label: string }[] {
	const tags = [...new Set(rows.flatMap((r) => r.tags))]
		.filter((t) => t.trim() !== '')
		.sort((a, b) => a.localeCompare(b));
	return [{ value: TAG_ANY, label: 'Any' }, ...tags.map((t) => ({ value: t, label: t }))];
}

/** The Used in filter's options: "Any matter" first, then each matter using a skill. */
export function usedInOptions(
	matters: Map<string, SkillMatter[]>
): { value: string; label: string }[] {
	const byId = new Map<string, string>();
	for (const list of matters.values()) for (const m of list) byId.set(m.id, m.name);
	const sorted = [...byId.entries()].sort((a, b) => a[1].localeCompare(b[1]));
	return [
		{ value: USED_IN_ANY, label: 'Any matter' },
		...sorted.map(([id, name]) => ({ value: id, label: name }))
	];
}

/** What the selected skill's ⋯ menu holds, as ids (the page binds the handlers). */
export type SkillMenuAction = 'fork' | 'edit' | 'archive';

/**
 * A team skill that another version of its slug overrides. It has no page,
 * but its own row can still be forked, by id.
 */
function isOverriddenTeamSkill(
	row: SkillListRow
): row is SkillListRow & { userSkillId: string } {
	return row.scope === 'team' && row.overriddenBy !== null && row.userSkillId !== null;
}

/**
 * Where "Fork as my own" goes. A fork by slug copies the active version, so
 * an overridden team skill is addressed by its row id instead.
 */
export function skillForkHref(row: SkillListRow): string {
	return isOverriddenTeamSkill(row)
		? `/lq-ai/skills/new?fork_id=${encodeURIComponent(row.userSkillId)}`
		: `/lq-ai/skills/new?fork=${encodeURIComponent(row.slug)}`;
}

/**
 * The ⋯ menu of a selected skill (C44): "Fork as my own" for any skill with
 * a page (as the skill page offers it) and for an overridden team skill, and
 * "Edit" and "Archive" for the caller's own skills (as the old table row
 * did). An overridden built-in offers nothing: before the redesign it had no
 * link, fork or edit either.
 */
export function skillMenuActions(row: SkillListRow): SkillMenuAction[] {
	const out: SkillMenuAction[] = [];
	if (rowHasPage(row) || isOverriddenTeamSkill(row)) out.push('fork');
	if (row.kind === 'user' && row.userSkillId) out.push('edit', 'archive');
	return out;
}

/** The archive question, worded as the browser dialog was before. */
export function archiveConfirmTitle(row: SkillListRow): string {
	return `Archive "${row.title}"? You can recreate at the same slug afterwards.`;
}

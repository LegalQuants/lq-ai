/**
 * The Skills list under Customise (P2.4b; board #09; C44–C46): the row
 * model, its client-side search and filters, "Used in" from the matters
 * list, and which ⋯ actions each kind of row offers. Plus a server render
 * of the selected skill's right-sidebar panel.
 */
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import type { Project, SkillSummary, UserSkill } from '../types';
import {
	TAG_ANY,
	TYPE_ALL,
	TYPE_BUILTIN,
	TYPE_MINE,
	USED_IN_ANY,
	archiveConfirmTitle,
	buildSkillRows,
	filterSkillRows,
	formatLabel,
	mattersBySlug,
	rowHasPage,
	scopeLabel,
	skillForkHref,
	skillMenuActions,
	skillMetaLine,
	tagOptions,
	usedInOptions,
	type SkillListRow
} from '../skills/skillsList';
import { forkSeedFromUserSkill } from '../skills/forkSeed';
import SkillDetailsPanel from '../components/SkillDetailsPanel.svelte';

function builtin(name: string, extra: Partial<SkillSummary> = {}): SkillSummary {
	return { name, version: '1.0.1', scope: 'builtin', title: name.toUpperCase(), ...extra };
}

function userSkill(id: string, slug: string, extra: Partial<UserSkill> = {}): UserSkill {
	return {
		id,
		scope: 'user',
		owner_user_id: 'u1',
		owner_team_id: null,
		slug,
		display_name: `Mine ${slug}`,
		description: '',
		version: '0.1.0',
		tags: [],
		frontmatter_extra: {},
		body: '',
		slash_alias: null,
		forked_from: null,
		archived_at: null,
		created_at: '2026-11-01T00:00:00Z',
		updated_at: '2026-11-02T00:00:00Z',
		...extra
	};
}

const BUILTINS = [
	builtin('nda-review', { tags: ['contracts', 'nda'], description: 'Review an NDA.' }),
	builtin('nda-snapshot', { tags: ['nda'], output_format: 'table' })
];
const MINE = [
	userSkill('s1', 'nda-review', { tags: ['nda'] }),
	userSkill('s2', 'team-memo', { scope: 'team', owner_team_id: 't1', tags: ['memo'] }),
	userSkill('s3', 'my-table', { frontmatter_extra: { output_format: 'table' } })
];
const ACTIVE = new Map([
	['nda-review', 'user'],
	['nda-snapshot', 'builtin']
]);
const TEAMS = new Map([['t1', 'Legal Ops']]);

const rows = () => buildSkillRows(BUILTINS, MINE, ACTIVE, TEAMS);
const byKey = (key: string) => rows().find((r) => r.key === key)!;
const NO_FILTER = {
	query: '',
	type: TYPE_ALL,
	tag: TAG_ANY,
	format: 'all',
	usedIn: USED_IN_ANY
};
const keys = (list: SkillListRow[]) => list.map((r) => r.key);

describe('buildSkillRows', () => {
	it('gives only the personal winner the slug page and a fork by slug', () => {
		const team = userSkill('team', 'nda-review', { scope: 'team' });
		const [personal, shared, original] = buildSkillRows([BUILTINS[0]], [MINE[0], team], ACTIVE, TEAMS);
		expect(skillMenuActions(personal)).toEqual(['fork', 'edit', 'archive']);
		expect(shared.overriddenBy).toBe('user');
		expect(skillForkHref(personal)).toBe('/lq-ai/skills/new?fork=nda-review');
		expect(skillMenuActions(shared)).toEqual(['fork', 'edit', 'archive']);
		expect(skillForkHref(shared)).toBe('/lq-ai/skills/new?fork_id=team');
		expect(rowHasPage(shared)).toBe(false);
		expect(rowHasPage(original)).toBe(false);
	});

	it('requires the resolved team ID and limits the result to that slug', () => {
		const team = MINE[1];
		const other = userSkill('other', 'other', { scope: 'team' });
		const scopes = new Map([[team.slug, 'team'], [other.slug, 'team']]);
		const resolve = (id: string | null) =>
			buildSkillRows([], [team, other], scopes, TEAMS, id ? { slug: team.slug, id } : null);
		expect(rowHasPage(resolve(null)[0])).toBe(false);
		expect(rowHasPage(resolve('another-team')[0])).toBe(false);
		expect(rowHasPage(resolve(team.id)[0])).toBe(true);
		expect(resolve(team.id)[1].overriddenBy).toBeNull();
		expect(rowHasPage(buildSkillRows([], [MINE[0]], new Map(), TEAMS)[0])).toBe(false);
	});

	it('lists every built-in and every editable skill once, keyed by kind and id', () => {
		expect(keys(rows())).toEqual([
			'user:s1',
			'user:s2',
			'user:s3',
			'builtin:nda-review',
			'builtin:nda-snapshot'
		]);
	});

	it('marks both sides of a shadow: the overridden built-in and the shadowing skill', () => {
		expect(byKey('builtin:nda-review').overriddenBy).toBe('user');
		expect(byKey('builtin:nda-snapshot').overriddenBy).toBeNull();
		expect(byKey('user:s1').shadowsBuiltin).toBe(true);
		expect(byKey('user:s2').shadowsBuiltin).toBe(false);
	});

	it('carries the format, the team name and the edit id', () => {
		expect(byKey('builtin:nda-snapshot').format).toBe('table');
		expect(byKey('user:s3').format).toBe('table');
		expect(byKey('user:s1').format).toBe('prose');
		expect(byKey('user:s2').teamName).toBe('Legal Ops');
		expect(byKey('user:s2').userSkillId).toBe('s2');
		expect(byKey('builtin:nda-review').userSkillId).toBeNull();
	});

	it('names an unknown team "unknown", as the old Scope column did', () => {
		const [row] = buildSkillRows([], [userSkill('x', 'x', { scope: 'team', owner_team_id: 'gone' })], new Map(), TEAMS);
		expect(scopeLabel(row)).toBe('Team · unknown');
		const [orphan] = buildSkillRows([], [userSkill('y', 'y', { scope: 'team' })], new Map(), TEAMS);
		expect(scopeLabel(orphan)).toBe('Team · unknown');
	});
});

describe('labels', () => {
	it('scope, format and the meta line', () => {
		expect(scopeLabel(byKey('builtin:nda-snapshot'))).toBe('Built-in');
		expect(scopeLabel(byKey('user:s1'))).toBe('Personal');
		expect(scopeLabel(byKey('user:s2'))).toBe('Team · Legal Ops');
		expect(formatLabel('table')).toBe('Tabular');
		expect(formatLabel('prose')).toBe('Prose');
		expect(formatLabel('report')).toBe('Report');
		expect(skillMetaLine(byKey('builtin:nda-snapshot'))).toBe('nda-snapshot · v1.0.1 · built-in');
		// The team's name keeps its case.
		expect(skillMetaLine(byKey('user:s2'))).toBe('team-memo · v0.1.0 · team · Legal Ops');
	});
});

describe('filterSkillRows', () => {
	it('searches the name, slug, description and tags, ignoring case', () => {
		const f = (query: string) => keys(filterSkillRows(rows(), { ...NO_FILTER, query }));
		expect(f('  REVIEW an')).toEqual(['builtin:nda-review']);
		expect(f('memo')).toEqual(['user:s2']);
		expect(f('mine my')).toEqual(['user:s3']);
		expect(f('')).toHaveLength(5);
	});

	it('filters by type: built-in or mine', () => {
		const f = (type: string) => keys(filterSkillRows(rows(), { ...NO_FILTER, type }));
		expect(f(TYPE_BUILTIN)).toEqual(['builtin:nda-review', 'builtin:nda-snapshot']);
		expect(f(TYPE_MINE)).toEqual(['user:s1', 'user:s2', 'user:s3']);
	});

	it('filters by tag and by format', () => {
		expect(keys(filterSkillRows(rows(), { ...NO_FILTER, tag: 'nda' }))).toEqual([
			'user:s1',
			'builtin:nda-review',
			'builtin:nda-snapshot'
		]);
		expect(keys(filterSkillRows(rows(), { ...NO_FILTER, format: 'table' }))).toEqual([
			'user:s3',
			'builtin:nda-snapshot'
		]);
	});

	it('filters by the matter a skill is used in, by slug', () => {
		const matters = mattersBySlug([
			{ id: 'm1', name: 'Kestrel', attached_skill_names: ['nda-review', 'nda-review'] },
			{ id: 'm2', name: 'Larkspur', attached_skill_names: ['team-memo'] }
		] as Project[]);
		expect(matters.get('nda-review')).toEqual([{ id: 'm1', name: 'Kestrel' }]);
		expect(keys(filterSkillRows(rows(), { ...NO_FILTER, usedIn: 'm1' }, matters))).toEqual([
			'user:s1',
			'builtin:nda-review'
		]);
		expect(usedInOptions(matters)).toEqual([
			{ value: USED_IN_ANY, label: 'Any matter' },
			{ value: 'm1', label: 'Kestrel' },
			{ value: 'm2', label: 'Larkspur' }
		]);
	});

	it('a skill tagged "any" or "all" cannot collide with the "Any" choices', () => {
		const tagged = buildSkillRows(
			[builtin('odd', { tags: ['any', 'all', '  '] })],
			[],
			new Map(),
			new Map()
		);
		const values = tagOptions(tagged).map((o) => o.value);
		expect(new Set(values).size).toBe(values.length);
		expect(values).toEqual([TAG_ANY, 'all', 'any']);
		expect(filterSkillRows(tagged, { ...NO_FILTER, tag: 'any' })).toHaveLength(1);
		expect(filterSkillRows(rows(), { ...NO_FILTER, tag: TAG_ANY })).toHaveLength(5);
		const matters = mattersBySlug([{ id: 'any', name: 'Odd id', attached_skill_names: ['odd'] }] as Project[]);
		const usedIn = usedInOptions(matters).map((o) => o.value);
		expect(new Set(usedIn).size).toBe(usedIn.length);
	});

	it('offers each tag once, "Any" first', () => {
		expect(tagOptions(rows()).map((o) => o.value)).toEqual([TAG_ANY, 'contracts', 'memo', 'nda']);
	});
});

describe('the ⋯ menu per row', () => {
	it('own skills: fork, edit and archive; built-ins: fork; an overridden built-in: nothing', () => {
		expect(skillMenuActions(byKey('user:s1'))).toEqual(['fork', 'edit', 'archive']);
		expect(skillMenuActions(byKey('builtin:nda-snapshot'))).toEqual(['fork']);
		expect(skillMenuActions(byKey('builtin:nda-review'))).toEqual([]);
		expect(rowHasPage(byKey('builtin:nda-review'))).toBe(false);
	});

	it('forks a team skill that another team version overrides by its own id', () => {
		const team = MINE[1];
		const scopes = new Map([[team.slug, 'team']]);
		const row = (activeId: string | null) =>
			buildSkillRows([], [team], scopes, TEAMS, activeId ? { slug: team.slug, id: activeId } : null)[0];
		expect(skillMenuActions(row('another-team'))).toContain('fork');
		expect(skillForkHref(row('another-team'))).toBe('/lq-ai/skills/new?fork_id=s2');
		// The active row forks by slug; an unverified one is not known to be either.
		expect(skillForkHref(row(team.id))).toBe('/lq-ai/skills/new?fork=team-memo');
		expect(skillMenuActions(row(null))).toEqual(['edit', 'archive']);
	});

	it('asks the archive question in the old dialog\'s words', () => {
		expect(archiveConfirmTitle(byKey('user:s1'))).toBe(
			'Archive "Mine nda-review"? You can recreate at the same slug afterwards.'
		);
	});
});

describe('forkSeedFromUserSkill', () => {
	const team = userSkill('team', 'nda-review', {
		scope: 'team',
		display_name: 'Team NDA review',
		description: 'The team version.',
		body: 'Team instructions.',
		version: '2.1.0',
		tags: ['team'],
		slash_alias: '/team-nda'
	});

	it('seeds a personal copy from that row, without its alias or version', () => {
		expect(forkSeedFromUserSkill(team)).toEqual({
			displayName: 'Team NDA review (fork)',
			description: 'The team version.',
			body: 'Team instructions.',
			tags: ['team'],
			slashAlias: null,
			version: '1.0.0',
			scope: 'user',
			forkedFrom: 'nda-review'
		});
	});

	it('keeps a table skill\'s columns and defaults', () => {
		const seed = forkSeedFromUserSkill({
			...team,
			frontmatter_extra: {
				output_format: 'table',
				minimum_inference_tier: 2,
				columns: [{ name: 'Term', query: 'What is the term?' }]
			}
		});
		expect(seed.outputMode).toBe('table');
		expect(seed.columns).toEqual([
			{
				name: 'Term',
				query: 'What is the term?',
				ensemble_verification: null,
				minimum_inference_tier: null
			}
		]);
		expect(seed.tableDefaults).toEqual({ minimum_inference_tier: 2 });
	});
});

describe('SkillDetailsPanel (server render)', () => {
	const html = (props: { row: SkillListRow } & Record<string, unknown>) =>
		render(SkillDetailsPanel, { props }).body;

	it('links the name to the skill page and offers Try it, the menu and Used in', () => {
		const body = html({
			row: byKey('builtin:nda-snapshot'),
			matters: [{ id: 'm1', name: 'Kestrel' }],
			menuItems: [{ id: 'fork', label: 'Fork as my own', onSelect: () => {} }]
		});
		expect(body).toMatch(/<a[^>]*href="\/lq-ai\/skills\/nda-snapshot"[^>]*data-testid="lq-ai-skill-details-link"/);
		expect(body).toContain('nda-snapshot · v1.0.1 · built-in');
		expect(body).toMatch(/href="\/lq-ai\/skills\/nda-snapshot\?tab=try"/);
		expect(body).toContain('More actions for NDA-SNAPSHOT');
		expect(body).toContain('href="/lq-ai/matters/m1"');
		expect(body).not.toContain('lq-ai-builtin-shadow-notice');
	});

	it('an overridden built-in shows the notice and no link, Try it or menu', () => {
		const body = html({ row: byKey('builtin:nda-review'), matters: null, menuItems: [] });
		expect(body).toContain('data-testid="lq-ai-builtin-shadow-notice"');
		expect(body).toContain('Your personal version overrides this built-in.');
		expect(body).not.toContain('lq-ai-skill-details-link');
		expect(body).not.toContain('?tab=try');
		expect(body).not.toContain('More actions');
		// Matters that could not be loaded hide "Used in" rather than claim none.
		expect(body).not.toContain('Used in');
	});

	it('shows an action error and the last edit for an own skill', () => {
		const body = html({ row: byKey('user:s1'), actionError: 'Nope', menuItems: [] });
		expect(body).toMatch(/role="alert"[^>]*>Nope</);
		expect(body).toContain('data-testid="lq-ai-skill-details-updated"');
		expect(body).toContain('data-testid="lq-ai-skill-details-shadows"');
		expect(body).toContain('No matters yet.');
	});
});

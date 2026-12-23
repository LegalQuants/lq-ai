/**
 * All matters (P2.3, board #06) and the Updated filter it shares with All chats: the pure list
 * logic.
 */
import { describe, expect, it, vi } from 'vitest';

import type { Project } from '../types';
import { UPDATED_ANY, UPDATED_OPTIONS, listDate, updatedWithin } from '../lists/updated';
import {
	ACCESS_ALL,
	ACCESS_OPTIONS,
	PRIVILEGED_ANY,
	PRIVILEGED_OPTIONS,
	filterMatters,
	matterContents,
	matterHref,
	mattersFiltered,
	statusFrom,
	tierFloorLabel
} from '../matters/mattersList';

const NOW = Date.parse('2026-12-04T12:00:00Z');
it('uses the current time when reapplying an Updated filter', () => {
	const clock = vi.spyOn(Date, 'now').mockReturnValue(NOW);
	try {
		const rows = [project({ updated_at: ago(1) })];
		const filters = { query: '', access: ACCESS_ALL, privileged: PRIVILEGED_ANY, updated: '1d' };
		expect(filterMatters(rows, filters)).toHaveLength(1);
		clock.mockReturnValue(NOW + 1);
		expect(filterMatters(rows, filters)).toHaveLength(0);
	} finally {
		clock.mockRestore();
	}
});

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

function project(over: Partial<Project> = {}): Project {
	return {
		id: 'p1',
		name: 'Kestrel',
		slug: 'kestrel',
		description: 'MSA renewal',
		owner_id: 'u1',
		privileged: false,
		minimum_inference_tier: null,
		attached_file_ids: [],
		attached_skill_names: [],
		attached_knowledge_base_ids: [],
		archived_at: null,
		share_scope: 'personal',
		created_at: ago(30),
		updated_at: ago(2),
		...over
	};
}

describe('the Updated filter and date', () => {
	it('offers "Any time" first, as a value no window can be', () => {
		expect(UPDATED_OPTIONS[0]).toEqual({ value: UPDATED_ANY, label: 'Any time' });
		expect(UPDATED_OPTIONS.map((o) => o.value)).toEqual(['', '1d', '7d', '30d', '90d', '365d']);
	});

	it('keeps rows inside the window and drops older ones and unreadable dates', () => {
		expect(updatedWithin(ago(6.9), '7d', NOW)).toBe(true);
		expect(updatedWithin(ago(7.1), '7d', NOW)).toBe(false);
		expect(updatedWithin(ago(0.5), '1d', NOW)).toBe(true);
		expect(updatedWithin(ago(2), '1d', NOW)).toBe(false);
		expect(updatedWithin(ago(364), '365d', NOW)).toBe(true);
		expect(updatedWithin('not a date', '7d', NOW)).toBe(false);
		expect(updatedWithin('not a date', UPDATED_ANY, NOW)).toBe(true);
		expect(updatedWithin(ago(900), UPDATED_ANY, NOW)).toBe(true);
	});

	it('writes a date as the boards do, with the year only when it is not this one', () => {
		expect(listDate('2026-10-21T12:00:00Z', NOW)).toBe('21 Oct');
		expect(listDate('2025-10-21T12:00:00Z', NOW)).toBe('21 Oct 2025');
		expect(listDate('nope', NOW)).toBe('');
		expect(listDate(null, NOW)).toBe('');
	});
});

describe('All matters', () => {
	const none = { query: '', access: ACCESS_ALL, privileged: PRIVILEGED_ANY, updated: UPDATED_ANY };
	const matters = [
		project({ id: 'a', name: 'Kestrel', share_scope: 'personal' }),
		project({
			id: 'b',
			name: 'Larkspur',
			slug: 'larkspur',
			description: 'Supplier diligence',
			privileged: true,
			minimum_inference_tier: 2,
			share_scope: 'org',
			updated_at: ago(40)
		}),
		project({ id: 'c', name: 'Handbook', slug: 'hb', description: null, share_scope: 'members' })
	];

	it('puts "All" or "Any" first in every filter, as values no real one can be', () => {
		expect(ACCESS_OPTIONS[0]).toEqual({ value: ACCESS_ALL, label: 'All' });
		expect(PRIVILEGED_OPTIONS[0]).toEqual({ value: PRIVILEGED_ANY, label: 'Any' });
		expect(ACCESS_OPTIONS.map((o) => o.value)).toEqual(['', 'personal', 'members', 'org']);
	});

	it('searches the name, description and slug, ignoring case', () => {
		const ids = (q: string) => filterMatters(matters, { ...none, query: q }, NOW).map((m) => m.id);
		expect(ids('kest')).toEqual(['a']);
		expect(ids('SUPPLIER')).toEqual(['b']);
		expect(ids('hb')).toEqual(['c']);
		expect(ids('  ')).toEqual(['a', 'b', 'c']);
	});

	it('filters by access, privilege and updated, and a matter with no scope matches only All', () => {
		const run = (f: Partial<typeof none>) =>
			filterMatters([...matters, project({ id: 'd', share_scope: undefined })], { ...none, ...f }, NOW).map(
				(m) => m.id
			);
		expect(run({ access: 'org' })).toEqual(['b']);
		expect(run({ access: 'members' })).toEqual(['c']);
		expect(run({ access: 'personal' })).toEqual(['a']);
		expect(run({})).toEqual(['a', 'b', 'c', 'd']);
		expect(run({ privileged: 'yes' })).toEqual(['b']);
		expect(run({ privileged: 'no' })).toEqual(['a', 'c', 'd']);
		expect(run({ updated: '30d' })).toEqual(['a', 'c', 'd']);
	});

	it('says when the search or a filter narrows the list', () => {
		expect(mattersFiltered(none)).toBe(false);
		expect(mattersFiltered({ ...none, query: 'x' })).toBe(true);
		expect(mattersFiltered({ ...none, access: 'org' })).toBe(true);
		expect(mattersFiltered({ ...none, privileged: 'no' })).toBe(true);
		expect(mattersFiltered({ ...none, updated: '7d' })).toBe(true);
	});

	it('reads Status as active unless it is archived', () => {
		expect(statusFrom('archived')).toBe('archived');
		expect(statusFrom('active')).toBe('active');
		expect(statusFrom('anything')).toBe('active');
	});

	it('counts the contents in a fixed order, leaving out kinds with none', () => {
		expect(
			matterContents(
				project({
					attached_file_ids: ['f1', 'f2'],
					attached_knowledge_base_ids: ['k'],
					attached_skill_names: ['nda-review']
				})
			).map((p) => p.label)
		).toEqual(['2 files', '1 knowledge base', '1 skill']);
		expect(matterContents(project({ attached_skill_names: ['a', 'b'] })).map((p) => p.label)).toEqual([
			'2 skills'
		]);
		expect(matterContents(project())).toEqual([]);
		expect(
			matterContents(project({ attached_file_ids: undefined, attached_knowledge_base_ids: undefined }))
		).toEqual([]);
	});

	it('writes the tier floor as the matter pages always have', () => {
		expect(tierFloorLabel(1)).toBe('Tier 1 only');
		expect(tierFloorLabel(3)).toBe('Tier 3 or stronger');
		expect(tierFloorLabel(null)).toBeNull();
		expect(tierFloorLabel(undefined)).toBeNull();
	});

	it('links a matter to its own page', () => {
		expect(matterHref('a b')).toBe('/lq-ai/matters/a%20b');
	});
});

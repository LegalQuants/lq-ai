/**
 * P2.5 — the Knowledge list's pure helpers (board #13; C49): document
 * counts, the A2 fields' presence, "Last used" wording and windows, the
 * Used in options and the client-side filters.
 */
import { describe, expect, it } from 'vitest';
import {
	LAST_USED_ANY,
	LAST_USED_NONE_TEXT,
	LAST_USED_OPTIONS,
	USED_IN_ANY,
	USED_IN_NONE_TEXT,
	documentsLabel,
	filterKnowledgeBases,
	hasLastUsed,
	hasUsedIn,
	rowHasLastUsed,
	rowHasUsedIn,
	kbStatusNote,
	knowledgeBaseHref,
	lastUsedLabel,
	matchesLastUsed,
	nextKnowledgeRefresh,
	matchesSearch,
	matchesUsedIn,
	usedInOptions,
	usedInPills
} from '../knowledge/knowledgeList';
import type { KnowledgeBase } from '../types';

// Local times, so "Today" and the short dates hold in every time zone.
const NOW = new Date(2026, 11, 4, 12);
const local = (m: number, d: number, h = 9) => new Date(2026, m, d, h).toISOString();

function kb(overrides: Partial<KnowledgeBase> = {}): KnowledgeBase {
	return {
		id: 'kb-1',
		name: 'Commercial precedents',
		owner_id: 'u1',
		hybrid_alpha: 0.5,
		file_count: 3,
		chunk_count: 40,
		created_at: '2026-10-01T00:00:00Z',
		updated_at: '2026-10-20T00:00:00Z',
		...overrides
	};
}

describe('documentsLabel', () => {
	it('counts documents and says so when there are none', () => {
		expect(documentsLabel({ file_count: 0 })).toBe('No documents');
		expect(documentsLabel({ file_count: 1 })).toBe('1 document');
		expect(documentsLabel({ file_count: 42 })).toBe('42 documents');
	});
});

describe('kbStatusNote', () => {
	it('keeps indexing and failed visible and lets the count speak otherwise', () => {
		expect(kbStatusNote('indexing')).toBe('indexing');
		expect(kbStatusNote('failed')).toBe('failed');
		expect(kbStatusNote('indexed')).toBeNull();
		expect(kbStatusNote('empty')).toBeNull();
	});
});

describe('A2 presence', () => {
	it('is absent on a response without the fields', () => {
		expect(hasUsedIn([kb()])).toBe(false);
		expect(hasLastUsed([kb()])).toBe(false);
		expect(hasUsedIn([])).toBe(false);
	});

	it('reads presence from the key: a null last_used_at and an empty used_in still count', () => {
		const row = kb({ used_in: [], last_used_at: null });
		expect(hasUsedIn([row])).toBe(true);
		expect(hasLastUsed([row])).toBe(true);
	});
});

describe('lastUsedLabel', () => {
	it('does not say "Never": a null means no use is recorded', () => {
		expect(lastUsedLabel(null, NOW)).toBe(LAST_USED_NONE_TEXT);
		expect(LAST_USED_NONE_TEXT).toBe('Not recorded');
	});

	it('says Today for a use on the same day, else a short date', () => {
		expect(lastUsedLabel(local(11, 4), NOW)).toBe('Today');
		const label = lastUsedLabel(local(9, 20), NOW);
		expect(label).not.toBe('Today');
		expect(label).toMatch(/20/);
	});
});

describe('the Used in wording', () => {
	it('does not claim the base is in no matter (archived, sandbox and unreadable matters are left out)', () => {
		expect(USED_IN_NONE_TEXT).toBe('No active matters you can see');
	});

	it('tells a row without the A2 keys from a row with empty values', () => {
		expect(rowHasUsedIn(kb())).toBe(false);
		expect(rowHasLastUsed(kb())).toBe(false);
		expect(rowHasUsedIn(kb({ used_in: [] }))).toBe(true);
		expect(rowHasLastUsed(kb({ last_used_at: null }))).toBe(true);
	});

	it('gives one pill per matter, keyed by id', () => {
		expect(usedInPills(kb({ used_in: [{ id: 'm1', name: 'Kestrel' }] }))).toEqual([
			{ label: 'Kestrel', key: 'm1' }
		]);
		expect(usedInPills(kb())).toEqual([]);
	});
});

describe('the filters', () => {
	const kestrel = { id: 'm-k', name: 'Kestrel' };
	const larkspur = { id: 'm-l', name: 'Larkspur' };
	const rows = [
		kb({ id: 'a', name: 'Alpha', used_in: [kestrel], last_used_at: '2026-12-02T00:00:00Z' }),
		kb({ id: 'b', name: 'Beta', description: 'House Clause library', used_in: [kestrel, larkspur], last_used_at: '2026-10-01T00:00:00Z' }),
		kb({ id: 'c', name: 'Gamma', used_in: [], last_used_at: null })
	];

	it('Used in offers "Any matter" first with the empty value, then each matter once, A–Z', () => {
		expect(usedInOptions(rows)).toEqual([
			{ value: USED_IN_ANY, label: 'Any matter' },
			{ value: 'm-k', label: 'Kestrel' },
			{ value: 'm-l', label: 'Larkspur' }
		]);
	});

	it('tells same-named matters apart by a stable number and sorts numbers naturally', () => {
		const many = [
			kb({ id: 'x', used_in: [{ id: 'id-b', name: 'Kestrel' }, { id: 'm10', name: 'Matter 10' }] }),
			kb({ id: 'y', used_in: [{ id: 'id-a', name: 'Kestrel' }, { id: 'm2', name: 'Matter 2' }] })
		];
		expect(usedInOptions(many)).toEqual([
			{ value: USED_IN_ANY, label: 'Any matter' },
			{ value: 'id-a', label: 'Kestrel (1)' },
			{ value: 'id-b', label: 'Kestrel (2)' },
			{ value: 'm2', label: 'Matter 2' },
			{ value: 'm10', label: 'Matter 10' }
		]);
	});

	it('a matter named "Any matter" or "" cannot collide with Any (ids, not names, are the values)', () => {
		const odd = [kb({ used_in: [{ id: 'm-x', name: 'Any matter' }] })];
		const opts = usedInOptions(odd);
		expect(opts.map((o) => o.value)).toEqual([USED_IN_ANY, 'm-x']);
		expect(matchesUsedIn(kb({ used_in: [] }), 'm-x')).toBe(false);
	});

	it('Last used windows exclude a base with no record, and Any keeps it', () => {
		expect(matchesLastUsed(rows[0], '7d', NOW)).toBe(true);
		expect(matchesLastUsed(rows[1], '7d', NOW)).toBe(false);
		expect(matchesLastUsed(rows[1], '90d', NOW)).toBe(true);
		expect(matchesLastUsed(rows[2], '90d', NOW)).toBe(false);
		expect(matchesLastUsed(rows[2], LAST_USED_ANY, NOW)).toBe(true);
	});

	it('a window includes its last moment and nothing older', () => {
		const day = 24 * 60 * 60 * 1000;
		const at = (ms: number) => kb({ last_used_at: new Date(NOW.getTime() - ms).toISOString() });
		expect(matchesLastUsed(at(7 * day), '7d', NOW)).toBe(true);
		expect(matchesLastUsed(at(7 * day + 60_000), '7d', NOW)).toBe(false);
	});

	it('Last used offers Any time first with a value no window has', () => {
		expect(LAST_USED_OPTIONS[0]).toEqual({ value: LAST_USED_ANY, label: 'Any time' });
		expect(LAST_USED_OPTIONS.slice(1).map((o) => o.value)).not.toContain(LAST_USED_ANY);
	});

	it('search matches the name or the description, case-insensitively', () => {
		expect(matchesSearch(rows[1], 'CLAUSE')).toBe(true);
		expect(matchesSearch(rows[0], 'clause')).toBe(false);
		expect(matchesSearch(rows[0], '  ')).toBe(true);
	});

	it('refreshes at local midnight or one millisecond beyond a rolling cutoff', () => {
		const now = new Date(2026, 11, 5, 23, 59, 59);
		const atBoundary = kb({ last_used_at: new Date(now.getTime() - 7 * 86_400_000).toISOString() });
		expect(nextKnowledgeRefresh([atBoundary], LAST_USED_ANY, now)).toBe(1000);
		expect(nextKnowledgeRefresh([atBoundary], '7d', now)).toBe(1);
		expect(nextKnowledgeRefresh([atBoundary], '7d', new Date(+now + 1))).toBe(999);
	});

	it('combines search, Used in and Last used', () => {
		const candidates = [
			rows[0],
			{ ...rows[0], id: 'wrong-matter', used_in: [larkspur] },
			{ ...rows[0], id: 'wrong-name', name: 'Beta' },
			{ ...rows[0], id: 'too-old', last_used_at: rows[1].last_used_at }
		];
		const out = filterKnowledgeBases(candidates, { query: 'alpha', usedIn: 'm-k', lastUsed: '30d' }, NOW);
		expect(out.map((r) => r.id)).toEqual(['a']);
		expect(
			filterKnowledgeBases(rows, { query: '', usedIn: USED_IN_ANY, lastUsed: LAST_USED_ANY }, NOW)
		).toHaveLength(3);
	});
});

describe('knowledgeBaseHref', () => {
	it('links to the base page, encoding the id', () => {
		expect(knowledgeBaseHref({ id: 'a b' })).toBe('/lq-ai/knowledge/a%20b');
	});
});

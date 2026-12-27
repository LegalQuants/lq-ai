/**
 * P2.5 — the Knowledge tables rendered to HTML in node (`svelte/server`):
 * the list with and without the A2 fields, and a base's documents with a
 * failed, a partial and an in-progress row. `web/` has no DOM test
 * environment, so menus are not opened here.
 */
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import KnowledgeBaseTable from '../components/KnowledgeBaseTable.svelte';
import KnowledgeBaseUsage from '../components/KnowledgeBaseUsage.svelte';
import KnowledgeDocumentTable from '../components/KnowledgeDocumentTable.svelte';
import type { KnowledgeBase, KnowledgeBaseFile } from '../types';
import { LAST_USED_ANY, nextKnowledgeRefresh, shortDay } from '../knowledge/knowledgeList';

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

function headers(html: string): string[] {
	return [...html.matchAll(/<th[^>]*scope="col"[^>]*>([\s\S]*?)<\/th>/g)].map((m) =>
		m[1].replace(/<[^>]+>/g, '').replace(/<!--[\s\S]*?-->/g, '').trim()
	);
}

describe('KnowledgeBaseUsage (the opened base)', () => {
	const usage = (row: KnowledgeBase) =>
		render(KnowledgeBaseUsage, { props: { kb: row, now: NOW } }).body;

	it('shows both empty states, in the list’s words', () => {
		const html = usage(kb({ used_in: [], last_used_at: null }));
		expect(html).toContain('Used in');
		expect(html).toContain('No active matters you can see');
		expect(html).toContain('Last used');
		expect(html).toContain('Not recorded');
		expect(html).not.toContain('<time');
	});

	it('shows the matters and the date as the list does', () => {
		const html = usage(
			kb({ used_in: [{ id: 'm1', name: 'Kestrel Logistics' }], last_used_at: local(11, 4, 8) })
		);
		expect(html).toContain('Kestrel Logistics');
		expect(html).toContain(`datetime="${local(11, 4, 8)}"`);
		expect(html).toContain('Today');
	});

	it('says Today before local midnight and the date after it, as the list does (W076)', () => {
		// One recorded timestamp, both views, either side of midnight.
		const used = kb({ used_in: [], last_used_at: local(11, 23, 15) });
		const before = new Date(2026, 11, 23, 23, 59, 59);
		const after = new Date(2026, 11, 24, 0, 0, 1);
		const detailAt = (now: Date) =>
			render(KnowledgeBaseUsage, { props: { kb: used, now } }).body;
		const listAt = (now: Date) =>
			render(KnowledgeBaseTable, { props: { kbs: [used], showLastUsed: true, now } }).body;
		expect(detailAt(before)).toContain('Today');
		expect(listAt(before)).toContain('Today');
		expect(detailAt(after)).not.toContain('Today');
		expect(listAt(after)).not.toContain('Today');
		expect(detailAt(after)).toContain(shortDay(local(11, 23, 15), after));
		expect(listAt(after)).toContain(shortDay(local(11, 23, 15), after));
		// The page's clock moves on one second later, at midnight.
		expect(nextKnowledgeRefresh([], LAST_USED_ANY, before)).toBe(1000);
	});

	it('leaves out a field the response did not send', () => {
		expect(usage(kb())).not.toMatch(/Used in|Last used|Not recorded/);
		const html = usage(kb({ last_used_at: null }));
		expect(html).toContain('Last used');
		expect(html).not.toContain('Used in');
	});
});

describe('KnowledgeBaseTable', () => {
	it('without the A2 fields: no Used in or Last used column', () => {
		const html = render(KnowledgeBaseTable, { props: { kbs: [kb()], now: NOW } }).body;
		expect(headers(html)).toEqual(['Knowledge base', 'Documents', 'Updated']);
		expect(html).not.toContain('Not recorded');
	});

	it('with the A2 fields: both columns, honest wording for none', () => {
		const html = render(KnowledgeBaseTable, {
			props: {
				kbs: [
					kb({ id: 'a', used_in: [{ id: 'm1', name: 'Kestrel Logistics' }], last_used_at: local(11, 4, 8) }),
					kb({ id: 'b', name: 'Empty one', file_count: 0, chunk_count: 0, used_in: [], last_used_at: null })
				],
				showUsedIn: true,
				showLastUsed: true,
				now: NOW
			}
		}).body;
		expect(headers(html)).toEqual(['Knowledge base', 'Documents', 'Used in', 'Last used', 'Updated']);
		expect(html).toContain('Kestrel Logistics');
		expect(html).toContain('Today');
		expect(html).toContain('Not recorded');
		expect(html).toContain('No active matters you can see');
		expect(html).toContain('No documents');
		expect(html).not.toMatch(/>\s*Never\s*</);
	});

	it('shows a dash, read as not available, for a row sent without the A2 keys', () => {
		const html = render(KnowledgeBaseTable, {
			props: {
				kbs: [kb({ id: 'a', used_in: [], last_used_at: null }), kb({ id: 'b', name: 'No keys' })],
				showUsedIn: true,
				showLastUsed: true,
				now: NOW
			}
		}).body;
		expect(html.match(/data-testid="lq-ai-knowledge-not-available"/g)).toHaveLength(2);
		expect(html.match(/Not available/g)).toHaveLength(2);
		// The row that carries the keys still says what is known.
		expect(html.match(/No active matters you can see/g)).toHaveLength(1);
		expect(html.match(/Not recorded/g)).toHaveLength(1);
	});

	it('gives each short date its full date and time, hidden but read', () => {
		const updated = '2026-10-20T15:45:00Z';
		const used = local(11, 4, 8);
		const html = render(KnowledgeBaseTable, {
			props: { kbs: [kb({ updated_at: updated, used_in: [], last_used_at: used })], showLastUsed: true, now: NOW }
		}).body;
		for (const iso of [updated, used]) {
			expect(html).toContain(`datetime="${iso}"`);
			expect(html).toContain(`<span class="lq-kdate-full`);
			expect(html).toContain(new Date(iso).toLocaleString());
		}
		expect(html).toMatch(/<span aria-hidden="true">Today<\/span>/);
	});

	it('links each name to its page and keeps the card test id and status', () => {
		const html = render(KnowledgeBaseTable, { props: { kbs: [kb({ id: 'kb 9' })], now: NOW } }).body;
		expect(html).toMatch(/<a[^>]*href="\/lq-ai\/knowledge\/kb%209"[^>]*data-testid="lq-ai-knowledge-card"/);
		expect(html).toContain('data-kb-status="indexed"');
		expect(html).not.toMatch(/<h1/);
	});

	it('keeps an indexing or failed base visible beside its count', () => {
		const html = render(KnowledgeBaseTable, {
			props: {
				kbs: [
					kb({ id: 'i', file_count: 2, chunk_count: 0 }),
					kb({ id: 'f', ingestion_status: 'failed' })
				],
				now: NOW
			}
		}).body;
		expect(html).toMatch(/data-testid="lq-ai-knowledge-status"[^>]*>[\s\S]*?indexing/);
		expect(html).toMatch(/data-testid="lq-ai-knowledge-status"[^>]*>[\s\S]*?failed/);
	});

	it('marks an archived base', () => {
		const html = render(KnowledgeBaseTable, {
			props: { kbs: [kb({ archived_at: '2026-11-01T00:00:00Z' })], now: NOW }
		}).body;
		expect(html).toContain('Archived');
	});
});

function file(overrides: Partial<KnowledgeBaseFile> = {}): KnowledgeBaseFile {
	return {
		id: 'f1',
		owner_id: 'u1',
		filename: 'Kestrel MSA.pdf',
		mime_type: 'application/pdf',
		size_bytes: 1229,
		hash_sha256: 'x',
		ingestion_status: 'ready',
		ingest_status: 'ok',
		page_count: 4,
		created_at: '2026-10-20T00:00:00Z',
		attached_at: '2026-10-20T09:30:00Z',
		...overrides
	} as KnowledgeBaseFile;
}

describe('KnowledgeDocumentTable', () => {
	const files = [
		file({ id: 'ok' }),
		file({ id: 'ef', filename: 'Bramble NDA.txt', ingest_status: 'embed_failed', ingest_failure_reason: 'GatewayError: no embedding model' }),
		file({ id: 'pa', filename: 'Supply.txt', ingest_status: 'partial', ingest_failure_reason: 'Timeout after 3 of 9 batches' }),
		file({ id: 'pr', filename: 'New.pdf', ingestion_status: 'processing', ingest_status: null, page_count: null })
	];
	const html = render(KnowledgeDocumentTable, {
		props: {
			files,
			menuItemsFor: () => [{ id: 'detach', label: 'Detach', destructive: true, onSelect: () => {} }],
			now: NOW
		}
	}).body;

	it('draws the board’s columns', () => {
		expect(headers(html)).toEqual(['Document', 'Status', 'Size', 'Pages', 'Added', 'Actions']);
	});

	it('keeps each failure’s word, tone and reason visible', () => {
		expect(html).toContain('data-doc-status="embed_failed"');
		expect(html).toContain('embed failed');
		expect(html).toContain('GatewayError: no embedding model');
		expect(html).toContain('partial embed');
		expect(html).toContain('Timeout after 3 of 9 batches');
		expect(html).toContain('lq-kdt-status--embed_failed');
		expect(html.match(/data-testid="lq-ai-doc-failure-reason"/g)).toHaveLength(2);
	});

	it('gives Added its full date and time', () => {
		expect(html).toContain('datetime="2026-10-20T09:30:00Z"');
		expect(html).toContain(new Date('2026-10-20T09:30:00Z').toLocaleString());
	});

	it('shows work in progress and a missing page count', () => {
		expect(html).toContain('data-doc-status="processing"');
		expect(html).toContain('processing');
		expect(html).toContain('—');
		expect(html).toContain('1.2 KB');
	});

	it('gives each row a ⋯ menu named for its document', () => {
		expect(html).toContain('More actions for Bramble NDA.txt');
		expect(html.match(/data-testid="lq-ai-knowledge-doc-menu"/g)).toHaveLength(4);
		expect(html).toContain('data-doc-id="ef"');
	});
});

/**
 * P2.5 — a knowledge base's page (board #14; C29, C51): the helpers added
 * with the redesign. The status helpers it kept are covered in
 * knowledge-detail-helpers.test.ts.
 */
import { describe, expect, it } from 'vitest';
import {
	EMBED_ISSUE_BODY,
	archiveConfirmTitle,
	deleteConfirmTitle,
	detachConfirmTitle,
	embedIssueCount,
	embedIssueTitle,
	ARCHIVED_NOTE,
	kbDeleteEntry,
	KB_CHANGING_NOTE,
	kbMenuActions,
	kbMetaLine,
	kbTakesFile,
	matchesDocSearch,
	uploadFailureMessage,
	waitForFileReady
} from '../knowledge/knowledgeBasePage';
import type { KnowledgeBaseFile } from '../types';

function file(overrides: Partial<KnowledgeBaseFile> = {}): KnowledgeBaseFile {
	return {
		id: 'f1',
		owner_id: 'u1',
		filename: 'Kestrel MSA.pdf',
		mime_type: 'application/pdf',
		size_bytes: 1200,
		hash_sha256: 'x',
		ingestion_status: 'ready',
		ingest_status: 'ok',
		created_at: '2026-10-20T00:00:00Z',
		attached_at: '2026-10-20T00:00:00Z',
		...overrides
	} as KnowledgeBaseFile;
}

describe('the confirmations keep the browser dialogs’ wording', () => {
	it('Detach', () => {
		expect(detachConfirmTitle({ filename: 'a.pdf' })).toBe(
			'Detach "a.pdf" from this knowledge base? The file itself stays in your account; only the KB attachment is removed.'
		);
	});

	it('Archive and Unarchive', () => {
		expect(archiveConfirmTitle({ name: 'Precedents', archived_at: null })).toBe(
			'Archive "Precedents"? Archived KBs stop appearing in attach pickers but remain queryable from any matter still using them.'
		);
		expect(archiveConfirmTitle({ name: 'Precedents', archived_at: '2026-11-01T00:00:00Z' })).toBe(
			`Unarchive "Precedents"? It'll show up in the attach picker again.`
		);
	});

	it('Delete', () => {
		expect(deleteConfirmTitle({ name: 'Precedents' })).toBe(
			`Delete "Precedents"? This soft-deletes the KB (it's removed from listings but recoverable by an operator). Files attached to the KB are not deleted.`
		);
	});
});

describe('uploadFailureMessage', () => {
	it('names the failed file and keeps the cause', () => {
		expect(uploadFailureMessage('Kestrel MSA.pdf', 'Failed to fetch')).toBe(
			`Couldn't add "Kestrel MSA.pdf": Failed to fetch`
		);
	});
});

describe('kbMenuActions', () => {
	it('holds Archive then Delete for an active base, Unarchive then Delete for an archived one', () => {
		expect(kbMenuActions({ archived_at: null })).toEqual(['archive', 'delete']);
		expect(kbMenuActions({ archived_at: '2026-11-01T00:00:00Z' })).toEqual(['unarchive', 'delete']);
	});
});

describe('an archived base', () => {
	it('shows Delete disabled and says to unarchive first', () => {
		expect(kbDeleteEntry({ archived_at: '2026-11-01T00:00:00Z' }, false)).toEqual({
			label: 'Delete · Unarchive to delete',
			disabled: true
		});
		expect(ARCHIVED_NOTE).toContain('Unarchive it to add or detach documents, or to delete it.');
	});

	it('leaves Delete alone on an active base, disabled only while busy', () => {
		expect(kbDeleteEntry({ archived_at: null }, false)).toEqual({
			label: 'Delete',
			disabled: false
		});
		expect(kbDeleteEntry({ archived_at: null }, true).disabled).toBe(true);
	});
});

describe('kbTakesFile (W072)', () => {
	const active = { archived_at: null };
	const archived = { archived_at: '2026-11-01T00:00:00Z' };

	it('takes a file only on an active base with no Archive or Delete pending', () => {
		expect(kbTakesFile(active, false)).toBe(true);
	});

	it('refuses while a confirmed Archive or Delete is pending, before or after the pick', () => {
		// Archive (or Delete) confirmed first, then the file picked: still pending.
		expect(kbTakesFile(active, true)).toBe(false);
		// The picker opened first and the change came back before the pick: archived now.
		expect(kbTakesFile(archived, false)).toBe(false);
		expect(kbTakesFile(archived, true)).toBe(false);
	});

	it('says why a file picked during the change was not added', () => {
		expect(KB_CHANGING_NOTE).toMatch(/archived or deleted/);
	});
});

describe('embedIssueCount and the note', () => {
	it('counts embed failed and partial embed, not parse failures or work in progress', () => {
		const files = [
			file({ id: '1' }),
			file({ id: '2', ingest_status: 'embed_failed' }),
			file({ id: '3', ingest_status: 'partial' }),
			file({ id: '4', ingestion_status: 'failed' }),
			file({ id: '5', ingestion_status: 'processing', ingest_status: null })
		];
		expect(embedIssueCount(files)).toBe(2);
		expect(embedIssueCount([file()])).toBe(0);
	});

	it('says what is known, without naming a cause', () => {
		expect(embedIssueTitle(1)).toBe('Embedding failed or is incomplete for 1 document');
		expect(embedIssueTitle(3)).toBe('Embedding failed or is incomplete for 3 documents');
		expect(EMBED_ISSUE_BODY).toContain('reason when available');
		expect(EMBED_ISSUE_BODY).not.toMatch(/admin|provider/i);
	});
});

describe('waitForFileReady (the upload’s wait before attaching)', () => {
	function poller(statuses: (string | Error)[]) {
		let calls = 0;
		const sleeps: number[] = [];
		const getStatus = async () => {
			const s = statuses[Math.min(calls, statuses.length - 1)];
			calls += 1;
			if (s instanceof Error) throw s;
			return s;
		};
		const sleep = async (ms: number) => {
			sleeps.push(ms);
		};
		return { getStatus, sleep, calls: () => calls, sleeps };
	}

	it('stops at once on a failed ingestion, without waiting out the tries', async () => {
		const p = poller(['failed']);
		expect(await waitForFileReady(p.getStatus, p.sleep)).toBe(false);
		expect(p.calls()).toBe(1);
		expect(p.sleeps).toEqual([]);
	});

	it('stops at once when the status request fails', async () => {
		const p = poller([new Error('500')]);
		expect(await waitForFileReady(p.getStatus, p.sleep)).toBe(false);
		expect(p.calls()).toBe(1);
	});

	it('asks every second until ready', async () => {
		const p = poller(['pending', 'processing', 'ready']);
		expect(await waitForFileReady(p.getStatus, p.sleep)).toBe(true);
		expect(p.calls()).toBe(3);
		expect(p.sleeps).toEqual([1000, 1000]);
	});

	it('gives up after 30 tries', async () => {
		const p = poller(['processing']);
		expect(await waitForFileReady(p.getStatus, p.sleep)).toBe(false);
		expect(p.calls()).toBe(30);
	});
});

describe('matchesDocSearch', () => {
	it('matches the filename, case-insensitively; blank matches all', () => {
		expect(matchesDocSearch(file(), 'kestrel')).toBe(true);
		expect(matchesDocSearch(file(), 'larkspur')).toBe(false);
		expect(matchesDocSearch(file(), ' ')).toBe(true);
	});
});

describe('kbMetaLine', () => {
	it('keeps the old counts line', () => {
		expect(kbMetaLine({ file_count: 1, chunk_count: 1, hybrid_alpha: 0.5 })).toBe(
			'1 doc · 1 chunk · hybrid alpha 0.50'
		);
		expect(kbMetaLine({ file_count: 3, chunk_count: 120, hybrid_alpha: 0.25 })).toBe(
			'3 docs · 120 chunks · hybrid alpha 0.25'
		);
	});
});

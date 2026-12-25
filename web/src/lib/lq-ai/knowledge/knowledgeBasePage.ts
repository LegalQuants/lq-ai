/**
 * A knowledge base's page under Customise (interface-redesign P2.5; board
 * #14; C29, C51): pure helpers, so vitest covers them without a DOM.
 *
 * The page makes the calls it made before the redesign: `GET` the base and
 * its files, upload one file (`POST /files`, wait for it to be ready,
 * `POST /knowledge-bases/{id}/files`), Detach (`DELETE .../files/{file}`),
 * Archive and Unarchive (`PATCH` with `archived`), Delete (`DELETE`). Only
 * where the actions sit and how they confirm has changed: in ⋯ menus that
 * confirm in place, with the browser dialogs' wording.
 */

import type { KnowledgeBase, KnowledgeBaseFile } from '../types';

export function knowledgeBaseTitle(kb: Pick<KnowledgeBase, 'name' | 'archived_at'> | null): string {
	if (!kb) return 'Knowledge base';
	return kb.archived_at ? `${kb.name} (archived)` : kb.name;
}

/**
 * Effective per-row status combining the file-level `ingestion_status`
 * (parse pipeline) with the M3-0.3 / DE-276 document-level
 * `ingest_status` (embed pipeline). A file at `ingestion_status=ready`
 * whose document is `embed_failed` or `partial` surfaces with the
 * more-severe document-level state.
 */
export type DocStatus = 'ready' | 'processing' | 'pending' | 'failed' | 'embed_failed' | 'partial';

export function docStatusLabel(s: DocStatus): string {
	switch (s) {
		case 'ready':
			return 'ready';
		case 'processing':
			return 'processing';
		case 'pending':
			return 'pending';
		case 'failed':
			return 'failed';
		case 'embed_failed':
			return 'embed failed';
		case 'partial':
			return 'partial embed';
	}
}

/** The icon beside a status word: done, waiting or failed (ADR 0045 §1, WCAG 1.4.1). */
export type StatusIcon = 'check' | 'hourglass' | 'warning' | null;

export function docStatusIcon(s: DocStatus): StatusIcon {
	if (s === 'ready') return 'check';
	if (s === 'processing' || s === 'pending') return 'hourglass';
	return 'warning';
}

/** Resolve the effective per-row status for the doc-list pill. */
export function effectiveStatus(file: KnowledgeBaseFile): DocStatus {
	if (file.ingestion_status !== 'ready') return file.ingestion_status as DocStatus;
	if (file.ingest_status === 'embed_failed' || file.ingest_status === 'partial') {
		return file.ingest_status;
	}
	return 'ready';
}

/** Failure-reason string for the effective status, or null when there's no failure. */
export function effectiveFailureReason(file: KnowledgeBaseFile): string | null {
	const s = effectiveStatus(file);
	if (s === 'failed') return file.ingestion_error ?? null;
	if (s === 'embed_failed' || s === 'partial') return file.ingest_failure_reason ?? null;
	return null;
}

/** Human-readable file size; binary units (1 KiB = 1024 bytes). */
export function formatBytes(n: number): string {
	if (!Number.isFinite(n) || n < 0) return '—';
	if (n < 1024) return `${n} B`;
	const units = ['KB', 'MB', 'GB', 'TB'];
	let v = n / 1024;
	let i = 0;
	while (v >= 1024 && i < units.length - 1) {
		v /= 1024;
		i += 1;
	}
	return `${v.toFixed(v >= 10 ? 0 : 1)} ${units[i]}`;
}

/** Stable sort: ready first, then in-flight, failure states last; tie-break on filename. */
export function sortFiles(files: KnowledgeBaseFile[]): KnowledgeBaseFile[] {
	const rank: Record<string, number> = {
		ready: 0,
		processing: 1,
		pending: 2,
		partial: 3,
		embed_failed: 4,
		failed: 5
	};
	return [...files].sort((a, b) => {
		const d = (rank[effectiveStatus(a)] ?? 9) - (rank[effectiveStatus(b)] ?? 9);
		return d !== 0 ? d : a.filename.localeCompare(b.filename);
	});
}

/** Case-insensitive match on the filename. */
export function matchesDocSearch(file: KnowledgeBaseFile, query: string): boolean {
	const q = query.trim().toLowerCase();
	return q === '' || file.filename.toLowerCase().includes(q);
}

/** How many documents have no embedding or only part of one (embed failed, partial embed). */
export function embedIssueCount(files: KnowledgeBaseFile[]): number {
	return files.filter((f) => {
		const s = effectiveStatus(f);
		return s === 'embed_failed' || s === 'partial';
	}).length;
}

/**
 * The note over the documents when some embeddings failed (C51). It says
 * what is known: the embedding failed for these documents, and keyword
 * search still reaches their text. It does not guess the cause; each row
 * keeps its own reason.
 */
export function embedIssueTitle(count: number): string {
	return count === 1
		? 'Embedding failed or is incomplete for 1 document'
		: `Embedding failed or is incomplete for ${count} documents`;
}

/**
 * Wait for an uploaded file's ingestion to finish, so the attach call does
 * not get a 422: ask for its status every `intervalMs` (1 s), up to
 * `maxAttempts` (30) times. True once it is ready; false at once if it
 * failed or the status request fails, and false after the last try.
 */
export async function waitForFileReady(
	getStatus: () => Promise<string | undefined>,
	sleep: (ms: number) => Promise<void>,
	maxAttempts = 30,
	intervalMs = 1000
): Promise<boolean> {
	for (let i = 0; i < maxAttempts; i += 1) {
		try {
			const status = await getStatus();
			if (status === 'ready') return true;
			if (status === 'failed') return false;
		} catch {
			return false;
		}
		await sleep(intervalMs);
	}
	return false;
}

/** An upload's error, naming the file, so it is clear which one to retry. */
export function uploadFailureMessage(filename: string, message: string): string {
	return `Couldn't add "${filename}": ${message}`;
}

export const EMBED_ISSUE_BODY =
	'Keyword search still finds their text. Search by meaning misses the parts that were not embedded. Each affected row shows the reason when available.';

/** "3 docs · 120 chunks · hybrid alpha 0.50", as the page said before. */
export function kbMetaLine(kb: Pick<KnowledgeBase, 'file_count' | 'chunk_count' | 'hybrid_alpha'>): string {
	const docs = `${kb.file_count} ${kb.file_count === 1 ? 'doc' : 'docs'}`;
	const chunks = `${kb.chunk_count} ${kb.chunk_count === 1 ? 'chunk' : 'chunks'}`;
	return `${docs} · ${chunks} · hybrid alpha ${kb.hybrid_alpha.toFixed(2)}`;
}

/** The detach question, worded as the browser dialog was before. */
export function detachConfirmTitle(file: Pick<KnowledgeBaseFile, 'filename'>): string {
	return `Detach "${file.filename}" from this knowledge base? The file itself stays in your account; only the KB attachment is removed.`;
}

/** The archive or unarchive question, worded as the browser dialog was before. */
export function archiveConfirmTitle(kb: Pick<KnowledgeBase, 'name' | 'archived_at'>): string {
	return kb.archived_at
		? `Unarchive "${kb.name}"? It'll show up in the attach picker again.`
		: `Archive "${kb.name}"? Archived KBs stop appearing in attach pickers but remain queryable from any matter still using them.`;
}

/** The delete question, worded as the browser dialog was before. */
export function deleteConfirmTitle(kb: Pick<KnowledgeBase, 'name'>): string {
	return `Delete "${kb.name}"? This soft-deletes the KB (it's removed from listings but recoverable by an operator). Files attached to the KB are not deleted.`;
}

/**
 * What the base's ⋯ menu holds, as ids (the page binds the handlers):
 * Archive or Unarchive, then Delete, as the two header buttons were. Both
 * confirm first, as the browser dialogs did.
 */
export type KbMenuAction = 'archive' | 'unarchive' | 'delete';

export function kbMenuActions(kb: Pick<KnowledgeBase, 'archived_at'>): KbMenuAction[] {
	return [kb.archived_at ? 'unarchive' : 'archive', 'delete'];
}

/*
 * An archived base can be read and unarchived, and nothing else: the api
 * answers Add, Detach and Delete with 404. The page disables them first.
 */
export const ARCHIVED_NOTE =
	'This knowledge base is archived. Unarchive it to add or detach documents, or to delete it.';

/** The Delete entry: on an archived base it is disabled and says what to do. */
export function kbDeleteEntry(
	kb: Pick<KnowledgeBase, 'archived_at'>,
	busy: boolean
): { label: string; disabled: boolean } {
	return kb.archived_at
		? { label: 'Delete · Unarchive to delete', disabled: true }
		: { label: 'Delete', disabled: busy };
}

/**
 * Whether the base takes a new document now: not while it is archived, and
 * not while a confirmed Archive, Unarchive or Delete is still on its way to
 * the server (the file would be uploaded and its attach then refused, left
 * loose). The page asks this both for "Add document" and again when a file is
 * picked, since the picker may have opened before the change was confirmed.
 */
export function kbTakesFile(kb: Pick<KnowledgeBase, 'archived_at'>, changing: boolean): boolean {
	return !kb.archived_at && !changing;
}

/** Why a file picked while the base was changing was not added. */
export const KB_CHANGING_NOTE =
	'The knowledge base was being archived or deleted. Add it again once that has finished.';

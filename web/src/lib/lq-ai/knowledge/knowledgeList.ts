/**
 * The Knowledge list under Customise (interface-redesign P2.5; board #13;
 * C49): pure helpers, so vitest covers them without a DOM.
 *
 * The page loads what it loaded before the redesign, `GET /knowledge-bases`
 * (the caller's active bases, unpaginated), and does the searching and
 * filtering here on the client.
 *
 * "Used in" and "Last used" come from the A2 api change (`used_in`,
 * `last_used_at` on each base). Until that change is deployed the fields are
 * absent: their columns and filters are left out, never shown empty.
 * Presence is read from the key, not the value, because `last_used_at: null`
 * is a real answer ("no use recorded"), not a missing field.
 */

import type { KnowledgeBase, KnowledgeBaseMatterRef } from '../types';

export type KBListStatus = 'indexed' | 'indexing' | 'empty' | 'failed';

/**
 * Roll-up status of a base. The api's `KnowledgeBaseResponse` carries no
 * `ingestion_status` today, so in practice this is derived from the counts:
 * no files is "empty", chunks present is "indexed", files without chunks is
 * "indexing". The `ingestion_status` branches stay for a response that
 * carries one.
 */
export function kbListStatus(kb: KnowledgeBase): KBListStatus {
	if (kb.ingestion_status === 'failed') return 'failed';
	if (kb.ingestion_status === 'ready') return 'indexed';
	if (kb.ingestion_status === 'processing' || kb.ingestion_status === 'pending') {
		return 'indexing';
	}
	if ((kb.file_count ?? 0) === 0) return 'empty';
	return (kb.chunk_count ?? 0) > 0 ? 'indexed' : 'indexing';
}

export function kbStatusLabel(s: KBListStatus): string {
	switch (s) {
		case 'indexed':
			return 'indexed';
		case 'indexing':
			return 'indexing';
		case 'failed':
			return 'failed';
		case 'empty':
			return 'empty';
	}
}

/** The icon beside a status word: done, waiting or failed (ADR 0045 §1, WCAG 1.4.1). */
export type StatusIcon = 'check' | 'hourglass' | 'warning' | null;

export function kbStatusIcon(s: KBListStatus): StatusIcon {
	if (s === 'indexed') return 'check';
	if (s === 'indexing') return 'hourglass';
	if (s === 'failed') return 'warning';
	return null;
}

/**
 * The status word shown beside the document count, or null when the count
 * says it all (an indexed base reads "3 documents", an empty one "No
 * documents"). Indexing and failed stay visible on the list.
 */
export function kbStatusNote(s: KBListStatus): string | null {
	return s === 'indexing' || s === 'failed' ? kbStatusLabel(s) : null;
}

/** "No documents", "1 document", "42 documents" (from `file_count`). */
export function documentsLabel(kb: Pick<KnowledgeBase, 'file_count'>): string {
	const n = kb.file_count ?? 0;
	if (n === 0) return 'No documents';
	return n === 1 ? '1 document' : `${n} documents`;
}

/** Whether the response carries A2's "Used in" (`used_in` on a row). */
export function hasUsedIn(kbs: KnowledgeBase[]): boolean {
	return kbs.some((kb) => Array.isArray(kb.used_in));
}

/** Whether the response carries A2's "Last used" (the `last_used_at` key, even null). */
export function hasLastUsed(kbs: KnowledgeBase[]): boolean {
	return kbs.some((kb) => Object.prototype.hasOwnProperty.call(kb, 'last_used_at'));
}

/**
 * "Used in" when the list is empty. The api leaves out matters the caller
 * cannot read, so an empty list does not prove the base is in no matter:
 * the wording says only what the caller can see.
 */
export const USED_IN_NONE_TEXT = 'None you can see';

/** "Last used" when no use is recorded (A2 counts uses from its migration on). */
export const LAST_USED_NONE_TEXT = 'Not recorded';

function sameDay(a: Date, b: Date): boolean {
	return (
		a.getFullYear() === b.getFullYear() &&
		a.getMonth() === b.getMonth() &&
		a.getDate() === b.getDate()
	);
}

/** "20 Oct", or "20 Oct 2025" outside the current year; the raw text if unparseable. */
export function shortDay(iso: string, now: Date = new Date()): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	const opts: Intl.DateTimeFormatOptions =
		d.getFullYear() === now.getFullYear()
			? { day: 'numeric', month: 'short' }
			: { day: 'numeric', month: 'short', year: 'numeric' };
	return d.toLocaleDateString(undefined, opts);
}

/** The full date and time, for a title on a short date. */
export function fullDateTime(iso: string): string {
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/** "Today", a short date, or "Not recorded" for a null `last_used_at`. */
export function lastUsedLabel(iso: string | null | undefined, now: Date = new Date()): string {
	if (!iso) return LAST_USED_NONE_TEXT;
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return sameDay(d, now) ? 'Today' : shortDay(iso, now);
}

/** Filter value meaning "any matter": empty, never a matter id (a uuid). */
export const USED_IN_ANY = '';
/** Filter value meaning "any time": empty, never one of the windows below. */
export const LAST_USED_ANY = '';

export const LAST_USED_WINDOWS = { '7d': 7, '30d': 30, '90d': 90 } as const;
export type LastUsedWindow = keyof typeof LAST_USED_WINDOWS;

export const LAST_USED_OPTIONS: { value: string; label: string }[] = [
	{ value: LAST_USED_ANY, label: 'Any time' },
	{ value: '7d', label: 'Past 7 days' },
	{ value: '30d', label: 'Past 30 days' },
	{ value: '90d', label: 'Past 90 days' }
];

/** Case-insensitive match on the name or the description. */
export function matchesSearch(kb: KnowledgeBase, query: string): boolean {
	const q = query.trim().toLowerCase();
	if (q === '') return true;
	return [kb.name, kb.description ?? ''].some((s) => s.toLowerCase().includes(q));
}

export function matchesUsedIn(kb: KnowledgeBase, usedIn: string): boolean {
	if (usedIn === USED_IN_ANY) return true;
	return (kb.used_in ?? []).some((m) => m.id === usedIn);
}

/** Whether the base was last used inside the window; a base with no record never is. */
export function matchesLastUsed(kb: KnowledgeBase, window: string, now: Date = new Date()): boolean {
	if (window === LAST_USED_ANY) return true;
	const days = LAST_USED_WINDOWS[window as LastUsedWindow];
	if (days === undefined) return true;
	if (!kb.last_used_at) return false;
	const t = new Date(kb.last_used_at).getTime();
	if (Number.isNaN(t)) return false;
	return now.getTime() - t <= days * 24 * 60 * 60 * 1000;
}

export interface KnowledgeListFilters {
	query: string;
	usedIn: string;
	lastUsed: string;
}

export function filterKnowledgeBases(
	kbs: KnowledgeBase[],
	f: KnowledgeListFilters,
	now: Date = new Date()
): KnowledgeBase[] {
	return kbs.filter(
		(kb) =>
			matchesSearch(kb, f.query) &&
			matchesUsedIn(kb, f.usedIn) &&
			matchesLastUsed(kb, f.lastUsed, now)
	);
}

/** The Used in filter's options: "Any matter" first, then each matter once, A–Z. */
export function usedInOptions(kbs: KnowledgeBase[]): { value: string; label: string }[] {
	const byId = new Map<string, string>();
	for (const kb of kbs) for (const m of kb.used_in ?? []) byId.set(m.id, m.name);
	const sorted = [...byId.entries()].sort((a, b) => a[1].localeCompare(b[1]));
	return [
		{ value: USED_IN_ANY, label: 'Any matter' },
		...sorted.map(([id, name]) => ({ value: id, label: name }))
	];
}

/** The pills for the Used in cell. */
export function usedInPills(kb: KnowledgeBase): { label: string; key: string }[] {
	return (kb.used_in ?? []).map((m: KnowledgeBaseMatterRef) => ({ label: m.name, key: m.id }));
}

/** The detail page's address. */
export function knowledgeBaseHref(kb: Pick<KnowledgeBase, 'id'>): string {
	return `/lq-ai/knowledge/${encodeURIComponent(kb.id)}`;
}

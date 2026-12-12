/**
 * Pure helpers for the `/lq-ai/tabular` list page (M3-C3), extracted to
 * a sibling `.ts` file so vitest can exercise them without the svelte
 * transformer (mirrors the M3-A4 playbooks page-helpers pattern).
 */
import type {
	TabularExecutionStatus,
	TabularExecutionSummary
} from '$lib/lq-ai/types';
import type { PageHeaderContent } from '$lib/lq-ai/rightSidebar';

/**
 * Returns a new array sorted newest-first by `created_at` (ISO-8601
 * lexical comparison — safe because the strings are timezone-Z normal).
 */
export function sortTabularExecutionsByCreatedDesc(
	rows: TabularExecutionSummary[]
): TabularExecutionSummary[] {
	return [...rows].sort((a, b) => (a.created_at > b.created_at ? -1 : a.created_at < b.created_at ? 1 : 0));
}

/** Human-friendly label for the status enum (title-case English). */
export function formatTabularStatus(status: TabularExecutionStatus): string {
	switch (status) {
		case 'pending':
			return 'Pending';
		case 'running':
			return 'Running';
		case 'completed':
			return 'Completed';
		case 'failed':
			return 'Failed';
		case 'cancelled':
			return 'Cancelled';
	}
}

/**
 * `5 documents × 4 columns`: the review's size in words (boards #18, #20).
 * Singular and plural are handled for each part independently.
 */
export function formatDocsByColumns(documentCount: number, columnCount: number): string {
	const docs = `${documentCount} ${documentCount === 1 ? 'document' : 'documents'}`;
	const cols = `${columnCount} ${columnCount === 1 ? 'column' : 'columns'}`;
	return `${docs} × ${cols}`;
}

/** `5 documents × 4 columns = 20 cells` (board #18's Scope column). */
export function formatCellCount(documentCount: number, columnCount: number): string {
	const cells = documentCount * columnCount;
	return `${formatDocsByColumns(documentCount, columnCount)} = ${cells} ${cells === 1 ? 'cell' : 'cells'}`;
}

/**
 * Render a USD decimal-string as `$X.YY`. Null / empty / non-numeric
 * inputs return `—` so the list view stays readable when cost columns
 * are unset (pre-execute previews never persist; pending runs haven't
 * settled actual cost yet).
 */
export function formatCostUsd(value: string | null): string {
	if (value === null || value === '') return '—';
	const n = Number(value);
	if (!Number.isFinite(n)) return '—';
	return `$${n.toFixed(2)}`;
}

/**
 * The review's name: its skill, or "Ad-hoc columns" when the columns were
 * typed in the wizard (no skill bound): the wizard's own name for that mode
 * and board #18's wording.
 */
export function skillNameDisplay(skillName: string | null): string {
	return skillName ?? 'Ad-hoc columns';
}

/** A run's date, short and in the reader's locale: "May 22, 2026 · 3:00 PM". */
export function formatRunDate(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	const date = d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
	const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
	return `${date} · ${time}`;
}

/** The list page's header (board #18): its title and the main action. */
export function tabularListHeader(): PageHeaderContent {
	return {
		title: 'Tabular',
		actions: [
			{
				label: 'New tabular review',
				href: '/lq-ai/tabular/new',
				variant: 'primary',
				testId: 'lq-tabular-new-cta'
			}
		]
	};
}

/**
 * The list's cost figure: the reported actual for a completed run, the
 * estimate otherwise (the column is headed "Reported sum / estimate").
 */
export function listCostDisplay(
	row: Pick<TabularExecutionSummary, 'status' | 'cost_actual_usd' | 'cost_estimate_usd'>
): string {
	return row.status === 'completed'
		? formatCostUsd(row.cost_actual_usd)
		: formatCostUsd(row.cost_estimate_usd);
}

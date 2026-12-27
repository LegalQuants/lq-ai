/**
 * Pure helpers for the Tabular result view (`/lq-ai/tabular/[id]`).
 *
 * The +page.svelte holds the imperative polling + rendering; these
 * functions hold the deterministic decisions so the polling
 * machinery + progress display are testable without a browser
 * (mirrors the M3-A4 playbook-executions/page-helpers.ts pattern).
 *
 * Constants:
 * - `TABULAR_POLL_INTERVAL_MS` = 3000 — matches the M3-A4 playbook
 *   execution view's 3-second poll. Tabular runs are much longer
 *   (potentially hours), so the choice trades server load for grid
 *   freshness; 3s is the existing accepted default.
 */
import type {
	TabularBulkOp,
	TabularBulkOpItem,
	TabularBulkOpKind,
	TabularCellConfidence,
	TabularCellResult,
	TabularExecution,
	TabularExecutionStatus,
	TabularResults
} from '$lib/lq-ai/types';
import { formatCostUsd } from '../page-helpers';

/** A sum of reported extraction costs is not a complete billing total. */
export function formatReportedExtractionCost(
	results: TabularResults | null,
	total: string | null,
	expectedCells: number
): string {
	const cells = results?.rows.flatMap((row) => Object.values(row.cells)) ?? [];
	const reported = cells.filter((cell) => {
		if (cell.cost_usd == null || cell.cost_usd.trim() === '') return false;
		const cost = Number(cell.cost_usd);
		if (!Number.isFinite(cost) || cost < 0) return false;
		// Pre-response failures use a zero placeholder without routing telemetry.
		return !(cell.confidence === 'failed' && cell.tier_used == null && cost === 0);
	});
	if (!reported.length || total == null || total.trim() === '' || !Number.isFinite(Number(total))) {
		return 'Extraction cost not reported';
	}
	const partial = reported.length < Math.max(expectedCells, cells.length);
	return `${formatCostUsd(total)} reported extraction cost${partial ? ' (partial)' : ''}`;
}

export const TABULAR_POLL_INTERVAL_MS = 3000;

/** Status the worker won't change without external operator action. */
export function isTerminalStatus(status: TabularExecutionStatus): boolean {
	return status === 'completed' || status === 'failed' || status === 'cancelled';
}

/**
 * Fraction of the grid that has been populated, in [0, 1]. The result
 * view's progress bar binds to this on running rows; the completed
 * state always returns 1 (the grid is full by definition).
 */
export function progressFraction(
	status: TabularExecutionStatus,
	results: TabularResults | null,
	documentCount: number,
	columnCount: number
): number {
	if (status === 'completed') return 1;
	if (!results) return 0;
	const expected = documentCount * columnCount;
	if (expected <= 0) return 0;
	let populated = 0;
	for (const row of results.rows) {
		populated += Object.keys(row.cells).length;
	}
	return Math.min(1, populated / expected);
}

/** Render a 0..1 fraction as `'N%'` with integer rounding. */
export function formatProgress(fraction: number): string {
	return `${Math.round(fraction * 100)}%`;
}

/**
 * Discriminator for the cell renderer:
 * - `'empty'` → cell hasn't been populated yet (still running).
 * - `'failed'` → extraction errored (Decision C-10: italic "not
 *   found" + amber chip).
 * - `'high' | 'medium' | 'low'` → Citation Engine confidence; chip
 *   colour comes from this.
 */
export type CellRenderState = 'empty' | 'failed' | 'high' | 'medium' | 'low';

export function cellRenderState(cell: TabularCellResult | undefined): CellRenderState {
	if (cell === undefined) return 'empty';
	return cell.confidence;
}

/** Short human-readable label for a confidence chip. */
export function confidenceChipLabel(confidence: TabularCellConfidence): string {
	switch (confidence) {
		case 'high':
			return 'High';
		case 'medium':
			return 'Med';
		case 'low':
			return 'Low';
		case 'failed':
			return 'Failed';
	}
}

// ----- Bulk operations (DE-304 / ADR 0040) -----

/** Operator-facing label for a bulk-op kind. */
export function bulkOpKindLabel(kind: TabularBulkOpKind): string {
	switch (kind) {
		case 'redline_rows':
			return 'Redline report';
		case 'summarize_column':
			return 'Column memo';
	}
}

/** A bulk op the worker is still processing (or hasn't picked up). */
export function isBulkOpActive(op: TabularBulkOp): boolean {
	return op.status === 'pending' || op.status === 'running';
}

/**
 * True while any bulk op is non-terminal — the page keeps polling the
 * detail endpoint in that window even though the execution itself is
 * terminal (the `bulk_ops` array embedded there is the read-side).
 */
export function hasActiveBulkOp(ops: TabularBulkOp[] | undefined): boolean {
	return (ops ?? []).some(isBulkOpActive);
}

/**
 * Honest one-line status for a bulk op's results panel header.
 * A completed batch with failed items MUST say so — the report never
 * reads as clean when rows failed (ADR 0040 D4 / C-10).
 */
export function bulkOpStatusSummary(op: TabularBulkOp): string {
	switch (op.status) {
		case 'pending':
			return 'Queued…';
		case 'running':
			return 'Running…';
		case 'failed':
			return 'Failed';
		case 'completed': {
			const summary = op.results?.summary;
			if (!summary) return 'Completed';
			if (summary.failed_items > 0) {
				return `Completed — ${summary.failed_items} of ${summary.total_items} item(s) FAILED`;
			}
			return `Completed — ${summary.total_items} item(s)`;
		}
	}
}

/**
 * Heading for one result item. Redline items are per-document; the
 * summarize-column memo (null document) is labelled by its column.
 */
export function bulkOpItemHeading(op: TabularBulkOp, item: TabularBulkOpItem): string {
	if (item.document_name) return item.document_name;
	if (op.kind === 'summarize_column') {
		const column = op.params['column_name'];
		return column ? `Memo — ${column}` : 'Memo';
	}
	return '(unknown document)';
}

/** Which cell is selected: its row's document and its column. */
export interface SelectedCellKey {
	documentId: string;
	columnName: string;
}

/**
 * The CSS selector of a selected cell's element in the grid, where focus
 * returns when its details close. `escape` is `CSS.escape` in the browser.
 */
export function cellSelector(key: SelectedCellKey, escape: (value: string) => string): string {
	const row = `[data-testid="lq-tabgrid-row"][data-document-id="${escape(key.documentId)}"]`;
	const cell = `[data-testid="lq-tabcell"][data-column-name="${escape(key.columnName)}"]`;
	return `${row} ${cell}`;
}

/** What the right sidebar shows for a selected cell (TabularCellDetails' props). */
export interface SelectedCellDetails {
	documentName: string;
	columnName: string;
	rowNumber: number;
	rowCount: number;
	question: string | null;
	cell: TabularCellResult;
}

/**
 * The selected cell's details, read from the latest execution, so a poll
 * that replaces the execution also refreshes what the sidebar shows. Null
 * when the cell has no result (not yet computed) or is not in the grid.
 */
export function selectedCellDetails(
	execution: Pick<TabularExecution, 'document_ids' | 'columns' | 'results'>,
	documentNameById: Record<string, string>,
	key: SelectedCellKey
): SelectedCellDetails | null {
	const index = execution.document_ids.indexOf(key.documentId);
	if (index === -1) return null;
	const row = execution.results?.rows.find((r) => r.document_id === key.documentId);
	const cell = row?.cells[key.columnName];
	if (!cell) return null;
	const column = execution.columns.find((c) => c.name === key.columnName);
	return {
		documentName: documentNameById[key.documentId] ?? row?.document_name ?? key.documentId,
		columnName: key.columnName,
		rowNumber: index + 1,
		rowCount: execution.document_ids.length,
		question: column?.query?.trim() ? column.query : null,
		cell
	};
}

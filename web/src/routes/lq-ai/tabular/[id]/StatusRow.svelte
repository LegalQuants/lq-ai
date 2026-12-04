<script lang="ts">
	/**
	 * The result's one status row (board #20, C48; interface-redesign P2.7):
	 * the status, the review's size, its cost and date on the left; the
	 * actions on the right. It gathers what main showed in two places (the
	 * header buttons and the status banner) and changes none of it:
	 *
	 * - "Cancel" shows while the run is not finished, as in main's banner.
	 * - The cost shows on a completed run only, with main's wording
	 *   (`formatReportedExtractionCost`) and the estimate beside it.
	 * - "Re-run as new execution" opens a blank new review, as on main (the
	 *   board's "Run again" label would promise the same documents and
	 *   columns, which it does not prefill).
	 * - "Export" is one menu of main's two formats, on a completed run only.
	 */
	import type { TabularExecution } from '$lib/lq-ai/types';
	import TabularExportMenu, {
		type TabularExportFormat
	} from '$lib/lq-ai/components/TabularExportMenu.svelte';
	import { formatReportedExtractionCost, isTerminalStatus } from './page-helpers';
	import { formatCostUsd, formatDocsByColumns, formatRunDate, formatTabularStatus } from '../page-helpers';

	export let execution: TabularExecution;
	export let docCount: number;
	export let colCount: number;
	export let cancelling = false;
	export let exportingFormat: TabularExportFormat | null = null;
	export let onCancel: () => void;
	export let onRerun: () => void;
	export let onExport: (format: TabularExportFormat) => void;
</script>

<div class="lq-tabres-status-row">
	<p class="lq-tabres-status-row__facts">
		<!-- A polite live region: a change of status while the page polls is
		     announced once ("Status: Completed"); a poll that leaves the status
		     as it was changes no text, so nothing is re-announced. -->
		<span
			class="lq-tabres-status-row__status"
			data-status={execution.status}
			role="status"
			aria-atomic="true"
			data-testid="lq-tabres-status"
			><span class="lq-tabres-status-row__hidden">{'Status: '}</span>{formatTabularStatus(
				execution.status
			)}</span
		>
		<span>{formatDocsByColumns(docCount, colCount)}</span>
		{#if execution.status === 'completed'}
			<span data-testid="lq-tabres-cost">
				{formatReportedExtractionCost(execution.results, execution.cost_actual_usd, docCount * colCount)}
				{#if execution.cost_estimate_usd}
					(est. {formatCostUsd(execution.cost_estimate_usd)})
				{/if}
			</span>
		{/if}
		<span data-testid="lq-tabres-date"
			>Created <time datetime={execution.created_at}>{formatRunDate(execution.created_at)}</time
			></span
		>
	</p>
	<div class="lq-tabres-status-row__actions">
		{#if !isTerminalStatus(execution.status)}
			<button
				type="button"
				class="lq-tabres-status-row__btn"
				data-testid="lq-tabres-cancel"
				on:click={onCancel}
				disabled={cancelling}
			>
				{cancelling ? 'Cancelling…' : 'Cancel'}
			</button>
		{/if}
		<button
			type="button"
			class="lq-tabres-status-row__btn"
			data-testid="lq-tabres-rerun"
			on:click={onRerun}>Re-run as new execution</button
		>
		{#if execution.status === 'completed'}
			<TabularExportMenu {exportingFormat} {onExport} />
		{/if}
	</div>
</div>

<style>
	.lq-tabres-status-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--lq-space-3);
	}
	.lq-tabres-status-row__facts {
		margin: 0;
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 10px;
		min-width: 0;
		font-size: 13px;
		color: var(--lq-text-tertiary);
	}
	/* The facts after the status, separated by a middle dot drawn in CSS at
	   the end of each fact, so a wrapped line never starts with a dot. */
	.lq-tabres-status-row__facts > span:not(:first-child):not(:last-child)::after {
		content: '·';
		margin-left: 10px;
		color: var(--lq-text-tertiary);
	}
	.lq-tabres-status-row__hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
		border: 0;
	}
	.lq-tabres-status-row__status {
		display: inline-flex;
		align-items: center;
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		padding: 1px 9px;
		font-size: 12px;
		font-weight: 600;
		color: var(--lq-text);
	}
	.lq-tabres-status-row__status[data-status='completed'] {
		border-color: var(--lq-success-border);
		color: var(--lq-success-text);
	}
	.lq-tabres-status-row__status[data-status='failed'] {
		border-color: var(--lq-error-border);
		color: var(--lq-error-text);
	}
	.lq-tabres-status-row__actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
	}
	.lq-tabres-status-row__btn {
		box-sizing: border-box;
		height: 32px;
		padding: 0 14px;
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		background: transparent;
		color: var(--lq-text);
		font: inherit;
		font-size: 13px;
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
	}
	.lq-tabres-status-row__btn:hover {
		background: var(--lq-surface-hover);
	}
	.lq-tabres-status-row__btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.lq-tabres-status-row__btn:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
</style>

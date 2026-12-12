<script lang="ts">
	/**
	 * Single tabular cell — M3-C3 sub-phase 4.
	 *
	 * Renders the cell value + a confidence chip (right-aligned). Click,
	 * Enter or Space dispatches `open` so the result-view parent can show
	 * this cell's details in the right sidebar (Decision C-2: hybrid chip +
	 * click surface; interface-redesign P2.7). The selected cell is marked
	 * `aria-current="true"` and drawn with the selected tone and a ring.
	 * Failed cells (Decision C-10) render italic "not found" + amber
	 * chip; visually distinct from the Citation Engine's red unverified.
	 */
	import { createEventDispatcher } from 'svelte';

	import type { TabularCellConfidence, TabularCellResult } from '$lib/lq-ai/types';

	type CellRenderState = 'empty' | 'failed' | 'high' | 'medium' | 'low';

	function cellRenderState(c: TabularCellResult | undefined): CellRenderState {
		if (c === undefined) return 'empty';
		return c.confidence;
	}

	function confidenceChipLabel(confidence: TabularCellConfidence): string {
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

	export let cell: TabularCellResult | undefined;
	/**
	 * Optional metadata — only used for the dispatched `open` event so
	 * the parent's cell details can name the column and the document.
	 */
	export let documentName: string = '';
	export let columnName: string = '';
	/** Whether this cell's details are showing in the right sidebar. */
	export let selected = false;

	const dispatch = createEventDispatcher<{ open: { documentName: string; columnName: string } }>();

	$: state = cellRenderState(cell) as CellRenderState;
	$: clickable = state !== 'empty';

	function handleClick(): void {
		if (!clickable) return;
		dispatch('open', { documentName, columnName });
	}

	function handleKey(e: KeyboardEvent): void {
		if (!clickable) return;
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			handleClick();
		}
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- role + tabindex are gated together on `clickable`; the static
     analyzer flags the dynamic tabindex without seeing the role guard. -->
<div
	class="lq-tabcell"
	data-state={state}
	data-testid="lq-tabcell"
	data-document-name={documentName}
	data-column-name={columnName}
	role={clickable ? 'button' : undefined}
	tabindex={clickable ? 0 : undefined}
	aria-current={clickable && selected ? 'true' : undefined}
	data-selected={clickable && selected ? 'true' : undefined}
	on:click={handleClick}
	on:keydown={handleKey}
>
	{#if state === 'empty'}
		<span class="lq-tabcell__placeholder" aria-label="not yet computed">…</span>
	{:else if state === 'failed'}
		<span class="lq-tabcell__failed" data-testid="lq-tabcell-failed">not found</span>
	{:else}
		<span class="lq-tabcell__value" data-testid="lq-tabcell-value">{cell?.value ?? ''}</span>
	{/if}

	{#if cell && state !== 'empty'}
		<span
			class="lq-tabcell__chip"
			data-confidence={cell.confidence}
			data-testid="lq-tabcell-chip"
			aria-label={`Confidence: ${confidenceChipLabel(cell.confidence)}`}
		>
			{confidenceChipLabel(cell.confidence)}
		</span>
	{/if}
</div>

<style>
	.lq-tabcell {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.5rem 0.625rem;
		min-height: 2.5rem;
		font-size: 0.875rem;
		color: var(--lq-text);
		background: transparent;
		border: 1px solid transparent;
		cursor: default;
	}
	.lq-tabcell[role='button'] {
		cursor: pointer;
	}
	.lq-tabcell[role='button']:hover {
		background: var(--lq-inset);
	}
	/* Board #20: the selected cell takes the selected tone and a 2px ring. */
	.lq-tabcell[data-selected='true'],
	.lq-tabcell[data-selected='true']:hover {
		background: var(--lq-selected);
		box-shadow: inset 0 0 0 2px var(--lq-text);
	}
	.lq-tabcell[role='button']:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: -2px;
	}
	.lq-tabcell__placeholder {
		color: var(--lq-text-secondary);
	}
	.lq-tabcell__value {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.lq-tabcell__failed {
		flex: 1;
		font-style: italic;
		color: var(--lq-text-secondary);
	}
	.lq-tabcell__chip {
		flex-shrink: 0;
		display: inline-block;
		padding: 0.0625rem 0.375rem;
		border-radius: var(--lq-radius-pill);
		font-size: 0.6875rem;
		font-weight: 600;
		letter-spacing: 0.02em;
		text-transform: uppercase;
	}
	.lq-tabcell__chip[data-confidence='high'] {
		background: var(--lq-success-soft);
		color: var(--lq-success);
	}
	.lq-tabcell__chip[data-confidence='medium'] {
		background: var(--lq-inset);
		color: var(--lq-text);
	}
	.lq-tabcell__chip[data-confidence='low'] {
		background: var(--lq-warning-soft);
		color: var(--lq-warning);
	}
	.lq-tabcell__chip[data-confidence='failed'] {
		/* Amber per Decision C-10 — distinct from Citation Engine's red
		   unverified state. */
		background: var(--lq-warning-soft);
		color: var(--lq-warning);
		border: 1px solid var(--lq-warning);
	}
</style>

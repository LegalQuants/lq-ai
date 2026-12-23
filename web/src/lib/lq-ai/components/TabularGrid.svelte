<script context="module" lang="ts">
	import type { TabularCellResult } from '$lib/lq-ai/types';

	export interface CellOpenEvent {
		documentId: string;
		documentName: string;
		columnName: string;
		cell: TabularCellResult | undefined;
	}
</script>

<script lang="ts">
	/**
	 * Tabular results grid — M3-C3 sub-phase 4.
	 *
	 * Renders the M × N grid as a single semantic <table> with sticky
	 * first column (document name) + sticky first row (column headers)
	 * via CSS `position: sticky`. Each cell is a `<TabularCell>` that
	 * dispatches `open` on click; this component re-dispatches with the
	 * full `CellOpenEvent` carrying the cell + its document / column
	 * coordinates so the parent can show the cell's details in the right
	 * sidebar (interface-redesign P2.7; a dialog before). `selected` marks
	 * the cell whose details are showing.
	 */
	import { createEventDispatcher } from 'svelte';

	import type {
		TabularColumnSpec,
		TabularResults
	} from '$lib/lq-ai/types';
	import TabularCell from './TabularCell.svelte';

	export let results: TabularResults | null;
	export let columns: TabularColumnSpec[];
	/**
	 * The execution's `document_ids` order — used to render rows for
	 * documents the worker hasn't filled yet (status='running'). Each
	 * id maps via `documentNameById[id]` to the row label; cells that
	 * haven't been produced yet render as `state='empty'`.
	 */
	export let documentIds: string[];
	export let documentNameById: Record<string, string>;
	/** The cell whose details the right sidebar shows, if any (P2.7). */
	export let selected: { documentId: string; columnName: string } | null = null;

	const dispatch = createEventDispatcher<{ open: CellOpenEvent }>();

	// Build a documentId → row.cells map so the renderer can render
	// in document_ids order without depending on the row ordering the
	// backend returns.
	$: rowByDocId = (() => {
		const m: Record<string, TabularResults['rows'][number]> = {};
		for (const r of results?.rows ?? []) {
			m[r.document_id] = r;
		}
		return m;
	})();

	function handleCellOpen(
		event: CustomEvent<{ documentName: string; columnName: string }>,
		documentId: string,
		cell: TabularCellResult | undefined
	): void {
		dispatch('open', {
			documentId,
			documentName: event.detail.documentName,
			columnName: event.detail.columnName,
			cell
		});
	}
</script>

<!-- The frame draws the border and clips the corners (the scrollbars too, when
     they are always shown); the named region inside it scrolls both ways, so
     the page never does. -->
<div class="lq-tabgrid__frame">
<div class="lq-tabgrid__scroll" data-testid="lq-tabgrid" role="region" aria-label="Results grid">
	<table class="lq-tabgrid" style:--grid-columns={columns.length + 1}>
		<thead>
			<tr>
				<th scope="col" class="lq-tabgrid__corner lq-tabgrid__sticky-col">Document</th>
				{#each columns as col (col.name)}
					<th
						scope="col"
						class="lq-tabgrid__sticky-row"
						data-testid="lq-tabgrid-header"
						data-column-name={col.name}
					>
						{col.name}
					</th>
				{/each}
			</tr>
		</thead>
		<tbody>
			{#each documentIds as docId (docId)}
				{@const row = rowByDocId[docId]}
				{@const name = documentNameById[docId] ?? docId}
				<tr data-testid="lq-tabgrid-row" data-document-id={docId}>
					<th
						scope="row"
						class="lq-tabgrid__sticky-col"
						data-testid="lq-tabgrid-row-label"
					>
						{name}
					</th>
					{#each columns as col (col.name)}
						{@const cell = row?.cells[col.name]}
						<td>
							<TabularCell
								{cell}
								documentName={name}
								columnName={col.name}
								selected={selected?.documentId === docId && selected?.columnName === col.name}
								on:open={(e) => handleCellOpen(e, docId, cell)}
							/>
						</td>
					{/each}
				</tr>
			{/each}
		</tbody>
	</table>
</div>
</div>

<style>
	/* Two boxes, so an always-visible (classic) scrollbar is clipped by the
	   rounded corner instead of drawing a square corner over it. */
	.lq-tabgrid__frame {
		max-width: 100%;
		overflow: hidden;
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-list);
		background: var(--lq-raised);
	}
	.lq-tabgrid__scroll {
		max-height: 32rem;
		overflow: auto;
	}
	.lq-tabgrid {
		border-collapse: separate;
		border-spacing: 0;
		/* Share the available width, including the document column. Keep a
		   readable floor when the frame is narrow or the review is wider. */
		table-layout: fixed;
		width: 100%;
		min-width: calc(var(--grid-columns) * 9rem);
	}
	.lq-tabgrid th {
		overflow-wrap: anywhere;
	}
	.lq-tabgrid th,
	.lq-tabgrid td {
		padding: 0;
		border-bottom: 1px solid var(--lq-border);
		border-right: 1px solid var(--lq-border);
		vertical-align: top;
	}
	/* The header row: surface tone, sentence case, small and quiet (C52, board #20). */
	.lq-tabgrid thead th {
		padding: 10px 12px;
		font-weight: 600;
		font-size: 12px;
		text-align: left;
		background: var(--lq-surface-muted);
		color: var(--lq-text-tertiary);
	}
	/* The last column and the last row draw no outer rule: the frame's border does. */
	.lq-tabgrid tr > :last-child {
		border-right: 0;
	}
	.lq-tabgrid tbody tr:last-child > * {
		border-bottom: 0;
	}
	.lq-tabgrid__sticky-row {
		position: sticky;
		top: 0;
		z-index: 2;
	}
	.lq-tabgrid__sticky-col {
		position: sticky;
		left: 0;
		z-index: 1;
		background: var(--lq-raised);
		font-weight: 600;
		font-size: 13px;
		padding: 0.625rem 0.75rem;
		text-align: left;
	}
	/* The corner sticks both ways and sits over both sticky edges (main only
	   stuck it to the left, so it scrolled away under the header row). */
	.lq-tabgrid__corner {
		top: 0;
		z-index: 3;
		background: var(--lq-surface-muted);
	}
	.lq-tabgrid tbody tr:nth-child(even) .lq-tabgrid__sticky-col {
		background: var(--lq-inset);
	}
</style>

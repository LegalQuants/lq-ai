<script lang="ts">
	/**
	 * LqTable — the list pattern's table (C24, C52): a real `<table>` in a
	 * rounded, bordered frame, with a header row shaded in the surface tone and
	 * set in sentence case, a hover tone on body rows and an optional selected
	 * row. Modeled on Mantine's Table and assembled like LqHoverCard:
	 *
	 *   <LqTable caption="Matters">
	 *     <LqTable.Head>
	 *       <LqTable.Row>
	 *         <LqTable.Th>Matter</LqTable.Th>
	 *         <LqTable.Th align="end" width="90px">Updated</LqTable.Th>
	 *       </LqTable.Row>
	 *     </LqTable.Head>
	 *     <LqTable.Body>
	 *       <LqTable.Row selected={id === selectedId}>
	 *         <LqTable.Th scope="row"><a href=…>Kestrel</a></LqTable.Th>
	 *         <LqTable.Td align="end">21 Oct</LqTable.Td>
	 *       </LqTable.Row>
	 *     </LqTable.Body>
	 *   </LqTable>
	 *   <LqListCount count={3} noun="matter" />
	 *
	 * Rows are never clickable themselves: a row's link or button lives in a
	 * cell, so the table keeps plain table semantics. The count sits under the
	 * frame as its own piece, LqListCount, as on the boards.
	 *
	 * `caption` names the table for screen readers; it is visually hidden
	 * unless `captionVisible`. A list whose board draws no header row (Skills,
	 * Saved prompts) keeps one for screen readers with `<LqTable.Head hidden>`.
	 */
	import type { LqSize } from '../types';

	export let caption = '';
	export let captionVisible = false;
	/** Row height: sm 10px, md 14px, lg 16px of vertical padding per cell. */
	export let size: LqSize = 'md';
	let klass = '';
	export { klass as class };
</script>

<div class="lq-table-frame {klass}">
	<table {...$$restProps} class="lq-table lq-table-{size}">
		{#if caption}
			<caption class:lq-table-caption-hidden={!captionVisible} class="lq-table-caption"
				>{caption}</caption
			>
		{/if}
		<slot />
	</table>
</div>

<style>
	.lq-table-frame {
		width: 100%;
		border: 1px solid var(--lq-border, #e4e4e7);
		border-radius: var(--lq-radius-list, 18px);
		overflow: hidden;
		background: var(--lq-raised, #ffffff);
	}

	.lq-table {
		width: 100%;
		border-collapse: collapse;
		color: var(--lq-text, #111114);
		font-size: 13.5px;
	}

	.lq-table-caption {
		padding: var(--lq-space-3, 12px) var(--lq-space-5, 20px);
		text-align: start;
		font-size: 14.5px;
		font-weight: 600;
	}
	.lq-table-caption-hidden {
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

	/* Cells. Th and Td are separate components; their shared look is set here
	   so a table's size reaches every cell. */
	.lq-table :global(th),
	.lq-table :global(td) {
		padding: 14px var(--lq-space-5, 20px);
		border-bottom: 1px solid var(--lq-border, #e4e4e7);
		text-align: start;
		vertical-align: middle;
	}
	.lq-table-sm :global(th),
	.lq-table-sm :global(td) {
		padding-block: 10px;
	}
	.lq-table-lg :global(th),
	.lq-table-lg :global(td) {
		padding-block: var(--lq-space-4, 16px);
	}

	/* The header row: surface tone, sentence case, small and quiet (C52). */
	.lq-table :global(thead th) {
		padding-block: 10px;
		background: var(--lq-surface-muted, #f1f1f3);
		color: var(--lq-text-tertiary, #65676f);
		font-size: 12px;
		font-weight: 600;
		text-transform: none;
		letter-spacing: normal;
		white-space: nowrap;
	}

	/* A body cell that names its row is a header for screen readers, but reads
	   as the row's title. */
	.lq-table :global(tbody th) {
		font-weight: 600;
	}

	.lq-table :global(tbody tr:last-child > *) {
		border-bottom: 0;
	}
	.lq-table :global(tbody tr) {
		transition: background 120ms ease;
	}
	.lq-table :global(tbody tr:hover) {
		/* Theme-dependent (a darkening in light, a lightening in dark): no fixed fallback. */
		background: var(--lq-surface-hover);
	}
	.lq-table :global(tbody tr[aria-current='true']) {
		background: var(--lq-selected, #e9e9ec);
	}
</style>

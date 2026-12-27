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
	 *         <LqTable.Th width="260px">Contents</LqTable.Th>
	 *         <LqTable.Th align="end" width="90px">Updated</LqTable.Th>
	 *       </LqTable.Row>
	 *     </LqTable.Head>
	 *     <LqTable.Body>
	 *       <LqTable.Row selected={id === selectedId}>
	 *         <LqTable.Th scope="row"><a href=… aria-current=…>Kestrel</a></LqTable.Th>
	 *         <LqTable.Td><LqPillCell items={…} noun="item" /></LqTable.Td>
	 *         <LqTable.Td align="end">21 Oct</LqTable.Td>
	 *       </LqTable.Row>
	 *     </LqTable.Body>
	 *   </LqTable>
	 *   <LqListCount count={3} noun="matter" />
	 *
	 * Attributes: `class` goes to the outer frame (the bordered box); every
	 * other attribute (`data-testid`, `aria-describedby`, …) goes to the
	 * `<table>`.
	 *
	 * Rows are never clickable themselves: a row's link or button lives in a
	 * cell, so the table keeps plain table semantics. The count sits under the
	 * frame as its own piece, LqListCount, as on the boards.
	 *
	 * `caption` names the table for screen readers; it is visually hidden
	 * unless `captionVisible`. Always give one: it also names the scrolling
	 * region below. A list whose board draws no header row (Skills, Saved
	 * prompts) keeps one for screen readers with `<LqTable.Head hidden>`.
	 *
	 * Narrow screens: the table keeps at least `minWidth` (640px by default);
	 * when that is wider than its frame (a phone), the frame scrolls sideways. It then becomes a focusable region named by the
	 * caption, so the hidden columns can be reached by keyboard (arrow keys
	 * once focused) as well as by touch. A column of pills (LqPillCell) needs
	 * a `width` on its heading, or it takes whatever room is left.
	 */
	import { onMount } from 'svelte';
	import type { LqSize } from '../types';

	export let caption = '';
	export let captionVisible = false;
	/** Row height: vertical cell padding of sm 10px, md 16px, lg 20px. */
	export let size: LqSize = 'md';
	/** The narrowest the table gets before its frame scrolls sideways, rather
	 *  than squeezing its columns until words break. Any CSS length. */
	export let minWidth = '640px';
	let klass = '';
	export { klass as class };

	let frameEl: HTMLDivElement | null = null;
	let overflowing = false;

	function measure(): void {
		if (frameEl) overflowing = frameEl.scrollWidth > frameEl.clientWidth + 1;
	}

	onMount(() => {
		measure();
		const observer = new ResizeObserver(measure);
		if (frameEl) {
			observer.observe(frameEl);
			const table = frameEl.querySelector('table');
			if (table) observer.observe(table);
		}
		return () => observer.disconnect();
	});
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	bind:this={frameEl}
	class="lq-table-frame {klass}"
	role={overflowing && caption ? 'region' : undefined}
	aria-label={overflowing && caption ? caption : undefined}
	tabindex={overflowing ? 0 : undefined}
>
	<table {...$$restProps} class="lq-table lq-table-{size}" style:min-width={minWidth}>
		{#if caption}
			<caption class:lq-table-caption-hidden={!captionVisible} class="lq-table-caption"
				>{caption}</caption
			>
		{/if}
		<slot />
	</table>
</div>

<style>
	/* Scrolls sideways when the table is wider (phones); the radius still
	   clips the corners. `position: relative` keeps visually hidden text
	   (the caption, an "Actions" heading) inside the scroller, or it would
	   widen the page. */
	.lq-table-frame {
		position: relative;
		width: 100%;
		box-sizing: border-box;
		border: 1px solid var(--lq-border, #e4e4e7);
		border-radius: var(--lq-radius-list, 18px);
		overflow-x: auto;
		overflow-y: hidden;
		background: var(--lq-raised, #ffffff);
	}
	.lq-table-frame:focus-visible {
		outline: 2px solid var(--lq-accent, #111114);
		outline-offset: 2px;
	}

	.lq-table {
		width: 100%;
		border-collapse: collapse;
		color: var(--lq-text, #111114);
		font-size: 13px;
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
	   so a table's size reaches every cell. md is board #06's rhythm. */
	.lq-table :global(th),
	.lq-table :global(td) {
		padding: var(--lq-space-4, 16px) var(--lq-space-5, 20px);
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
		padding-block: var(--lq-space-5, 20px);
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

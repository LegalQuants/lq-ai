<script lang="ts">
	/**
	 * LqPillCell — one line of pills that never wraps (C41): it shows as many
	 * pills as fit the cell and folds the rest into a "+N" pill.
	 *
	 *   <LqPillCell items={[{ label: '2 chats' }, { label: '1 file' }]} />
	 *   <LqPillCell items={matters} noun="matter" emptyText="None" />
	 *
	 * `noun` is singular and `plural` defaults to `noun` + "s", as for
	 * LqListCount: "+1, 1 more matter: Halden", "+2, 2 more matters: …".
	 *
	 * The hidden pills stay reachable: "+N" is a button whose accessible name
	 * starts with its visible text and lists them ("+2, 2 more matters:
	 * Larkspur, Handbook"). Hovering it shows a card with them; clicking or
	 * tapping it (Enter or Space by keyboard) pins the card open or closes it,
	 * and `aria-expanded` says which. Escape or a click outside closes it.
	 *
	 * The first pill always shows, cut short with an ellipsis if even it does
	 * not fit, so a cell is never only "+N". A cut-short first pill carries
	 * its full label as a `title`, and is listed in the "+N" card too.
	 *
	 * How many fit is measured in the browser (a hidden copy of every pill is
	 * measured against the cell's width; see `fitPillCount`). Before that, and
	 * in a server render, every pill shows, or at most `max` if it is set.
	 * `max` also caps the count after measuring. With no items the cell shows
	 * `emptyText`, if any. In a table, give the pills column a `width` on its
	 * heading (LqTable.Th): the cell fills the room it is given and never asks
	 * for more.
	 */
	import { onMount, tick } from 'svelte';
	import { Popover } from 'bits-ui';
	import LqPill from './LqPill.svelte';
	import {
		LQ_PILL_CELL_GAP,
		firstPillCut,
		fitPillCount,
		pillCardLabels,
		pillOverflowLabel
	} from './listPattern';
	import type { LqPillCellItem } from './types';

	export let items: LqPillCellItem[] = [];
	/** What a pill is, singular, for "+N": "matter". */
	export let noun = '';
	/** Defaults to `noun` + "s". */
	export let plural: string | undefined = undefined;
	export let emptyText = '';
	export let max: number | undefined = undefined;
	let klass = '';
	export { klass as class };

	let available = 0;
	let measureEl: HTMLDivElement | null = null;
	let moreEl: HTMLButtonElement | null = null;
	let mounted = false;
	let measured: number | null = null;
	let cut = false;

	// The "+N" card: open while hovered, or pinned by a click or tap.
	let pinned = false;
	let hovered = false;
	let hoverTimer: ReturnType<typeof setTimeout> | undefined;
	$: cardOpen = pinned || hovered;

	$: labels = items.map((item) => item.label);
	$: cap = max === undefined ? items.length : Math.max(1, Math.min(items.length, Math.floor(max)));
	$: shown = Math.min(measured ?? cap, items.length);
	$: hidden = labels.slice(shown);
	$: if (!hidden.length) handleOpenChange(false);
	$: overflowLabel = pillOverflowLabel(hidden, noun, plural);
	$: cardLabels = pillCardLabels(labels, shown, cut);

	async function measure(): Promise<void> {
		await tick();
		if (!measureEl || available <= 0) return;
		const widths = Array.from(
			measureEl.querySelectorAll<HTMLElement>('[data-lq-measure-pill]'),
			(el) => el.getBoundingClientRect().width
		);
		const more = measureEl.querySelector<HTMLElement>('[data-lq-measure-more]');
		const moreWidth = more?.getBoundingClientRect().width ?? 0;
		measured = fitPillCount(widths, available, LQ_PILL_CELL_GAP, () => moreWidth, max);
		cut = firstPillCut(widths, available, LQ_PILL_CELL_GAP, () => moreWidth, measured);
	}

	onMount(() => {
		mounted = true;
		return () => clearTimeout(hoverTimer);
	});

	$: if (mounted) void (items, available, max, measure());

	function toggle(): void {
		if (pinned) {
			pinned = false;
			hovered = false;
		} else {
			pinned = true;
		}
	}
	function hoverIn(): void {
		clearTimeout(hoverTimer);
		hovered = true;
	}
	function hoverOut(): void {
		clearTimeout(hoverTimer);
		hoverTimer = setTimeout(() => (hovered = false), 120);
	}
	function handleOpenChange(next: boolean): void {
		// Escape, a click outside, or the overflow trigger disappearing.
		if (!next) {
			clearTimeout(hoverTimer);
			pinned = false;
			hovered = false;
		}
	}
</script>

<div {...$$restProps} class="lq-pillcell {klass}" style:--lq-pillcell-gap="{LQ_PILL_CELL_GAP}px">
	{#if items.length === 0}
		{#if emptyText}<span class="lq-pillcell-empty">{emptyText}</span>{/if}
	{:else}
		<div class="lq-pillcell-row" bind:clientWidth={available}>
			{#each items.slice(0, shown) as item, index (item.key ?? `${index}:${item.label}`)}
				<span class="lq-pillcell-pill" class:lq-pillcell-pill-first={index === 0}>
					<LqPill text={item.label} title={index === 0 && cut ? item.label : undefined} />
				</span>
			{/each}
			{#if hidden.length > 0}
				<button
					type="button"
					class="lq-pillcell-more"
					aria-label={overflowLabel}
					aria-expanded={cardOpen}
					bind:this={moreEl}
					on:click={toggle}
					on:mouseenter={hoverIn}
					on:mouseleave={hoverOut}>+{hidden.length}</button
				>
			{/if}
		</div>
		<!-- A copy of every pill and of the widest "+N", never shown, to measure. -->
		<div class="lq-pillcell-measure" aria-hidden="true" bind:this={measureEl}>
			{#each items as item, index (item.key ?? `${index}:${item.label}`)}
				<LqPill text={item.label} data-lq-measure-pill="" />
			{/each}
			<span class="lq-pillcell-more" data-lq-measure-more="">+{items.length}</span>
		</div>
	{/if}
</div>

{#if hidden.length > 0 && cardOpen}
	<Popover.Root open={cardOpen} onOpenChange={handleOpenChange}>
		<Popover.Portal>
			<Popover.Content
				class="lq-pillcell-card"
				customAnchor={moreEl}
				side="bottom"
				align="start"
				sideOffset={4}
				trapFocus={false}
				aria-label={overflowLabel}
				onOpenAutoFocus={(event) => event.preventDefault()}
				onCloseAutoFocus={(event) => event.preventDefault()}
				onInteractOutside={(event) => {
					// A click on "+N" itself is its own toggle, not "outside".
					if (moreEl && event.target instanceof Node && moreEl.contains(event.target))
						event.preventDefault();
				}}
				onmouseenter={hoverIn}
				onmouseleave={hoverOut}
			>
				<ul class="lq-pillcell-hidden">
					{#each cardLabels as label, index (`${index}:${label}`)}
						<li><LqPill text={label} /></li>
					{/each}
				</ul>
			</Popover.Content>
		</Popover.Portal>
	</Popover.Root>
{/if}

<style>
	/* Clips the measuring copy, which may be wider than the cell. `width: 0`
	   with `min-width: 100%` fills the cell without asking for the pills'
	   width, so in a table the column's width decides how many pills show,
	   not the other way round. The gap comes from LQ_PILL_CELL_GAP, set
	   inline, so the measuring code and the CSS cannot disagree. */
	.lq-pillcell {
		position: relative;
		width: 0;
		min-width: 100%;
		overflow: hidden;
	}

	.lq-pillcell-empty {
		font-size: 13px;
		color: var(--lq-text-tertiary, #65676f);
	}

	.lq-pillcell-row {
		display: flex;
		flex-wrap: nowrap;
		align-items: center;
		gap: var(--lq-pillcell-gap);
		min-width: 0;
		overflow: hidden;
	}

	.lq-pillcell-pill {
		display: inline-flex;
		flex: none;
		min-width: 0;
	}
	/* The first pill may shrink, and is cut short, when even it does not fit. */
	.lq-pillcell-pill-first {
		flex: 0 1 auto;
	}
	.lq-pillcell-pill :global(.lq-pill) {
		box-sizing: border-box;
		max-width: 100%;
		min-width: 0;
		white-space: nowrap;
	}
	.lq-pillcell-pill :global(.lq-pill-label) {
		display: block;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.lq-pillcell-more {
		all: unset;
		box-sizing: border-box;
		flex: none;
		display: inline-flex;
		align-items: center;
		height: 22px;
		padding: 0 9px;
		border-radius: var(--lq-radius-pill, 999px);
		background: var(--lq-surface-muted, #f1f1f3);
		color: var(--lq-text, #111114);
		font-size: 12px;
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
	}
	/* Drawn inside the pill: the row clips anything outside it. */
	.lq-pillcell-more:focus-visible {
		outline: 2px solid var(--lq-accent, #111114);
		outline-offset: -2px;
	}

	/* Portaled to <body>, outside .lq-shell: sets its own type. No shadow in
	   dark (the ink token is transparent there); the border marks the edge. */
	:global(.lq-pillcell-card) {
		z-index: 50;
		padding: var(--lq-space-2, 8px);
		border: 1px solid var(--lq-border, #e4e4e7);
		/* A popover, so the menus' 12 px. */
		border-radius: var(--lq-radius-input, 12px);
		background: var(--lq-raised, #ffffff);
		color: var(--lq-text, #111114);
		font-family: var(--lq-font-sans, inherit);
		box-shadow: 0 1px 3px color-mix(in srgb, var(--lq-shadow-ink, #000000) 8%, transparent),
			0 1px 2px color-mix(in srgb, var(--lq-shadow-ink, #000000) 6%, transparent);
		outline: none;
	}
	.lq-pillcell-hidden {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--lq-space-1, 4px);
		margin: 0;
		padding: 0;
		list-style: none;
	}

	/* Laid out at full size whatever the cell's width, so each pill measures
	   at its natural width. */
	.lq-pillcell-measure {
		position: absolute;
		top: 0;
		left: 0;
		width: max-content;
		display: flex;
		gap: var(--lq-pillcell-gap);
		visibility: hidden;
		pointer-events: none;
		white-space: nowrap;
	}
	.lq-pillcell-measure > :global(*) {
		flex: none;
	}
</style>

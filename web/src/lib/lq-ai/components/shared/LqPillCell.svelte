<script lang="ts">
	/**
	 * LqPillCell — one line of pills that never wraps (C41): it shows as many
	 * pills as fit the cell and folds the rest into a "+N" pill.
	 *
	 *   <LqPillCell items={[{ label: '2 chats' }, { label: '1 file' }]} />
	 *   <LqPillCell items={matters} noun="matters" emptyText="None" />
	 *
	 * The hidden pills stay reachable three ways: "+N" is a button whose
	 * accessible name and title list them ("11 more matters: Kestrel, …"), and
	 * hovering or focusing it opens a hover card that shows them. The first
	 * pill always shows, cut short with an ellipsis if even it does not fit,
	 * so a cell is never only "+N".
	 *
	 * How many fit is measured in the browser (a hidden copy of every pill is
	 * measured against the cell's width; see `fitPillCount`). Before that, and
	 * in a server render, every pill shows, or at most `max` if it is set.
	 * `max` also caps the count after measuring. With no items the cell shows
	 * `emptyText`, if any.
	 */
	import { onMount, tick } from 'svelte';
	import LqPill from './LqPill.svelte';
	import LqHoverCard from './LqHoverCard';
	import { fitPillCount, pillOverflowLabel } from './listPattern';
	import type { LqPillCellItem } from './types';

	export let items: LqPillCellItem[] = [];
	/** What the hidden pills are, in the plural, for "+N": "matters". */
	export let noun = '';
	export let emptyText = '';
	export let max: number | undefined = undefined;
	let klass = '';
	export { klass as class };

	/** The space between two pills, in px; matches the row's `gap`. */
	const GAP = 6;

	let available = 0;
	let measureEl: HTMLDivElement | null = null;
	let mounted = false;
	let measured: number | null = null;

	$: cap = max === undefined ? items.length : Math.max(1, Math.min(items.length, Math.floor(max)));
	$: shown = Math.min(measured ?? cap, items.length);
	$: hidden = items.slice(shown).map((item) => item.label);
	$: overflowLabel = pillOverflowLabel(hidden, noun);

	async function measure(): Promise<void> {
		await tick();
		if (!measureEl || available <= 0) return;
		const widths = Array.from(
			measureEl.querySelectorAll<HTMLElement>('[data-lq-measure-pill]'),
			(el) => el.getBoundingClientRect().width
		);
		const more = measureEl.querySelector<HTMLElement>('[data-lq-measure-more]');
		const moreWidth = more?.getBoundingClientRect().width ?? 0;
		measured = fitPillCount(widths, available, GAP, () => moreWidth, max);
	}

	onMount(() => {
		mounted = true;
	});

	$: if (mounted) void (items, available, max, measure());
</script>

<div {...$$restProps} class="lq-pillcell {klass}">
	{#if items.length === 0}
		{#if emptyText}<span class="lq-pillcell-empty">{emptyText}</span>{/if}
	{:else}
		<div class="lq-pillcell-row" bind:clientWidth={available}>
			{#each items.slice(0, shown) as item, index (item.key ?? `${index}:${item.label}`)}
				<span class="lq-pillcell-pill" class:lq-pillcell-pill-first={index === 0}>
					<LqPill text={item.label} />
				</span>
			{/each}
			{#if hidden.length > 0}
				<LqHoverCard class="lq-pillcell-more-wrap">
					<LqHoverCard.Target>
						<button
							type="button"
							class="lq-pillcell-more"
							aria-label={overflowLabel}
							title={overflowLabel}>+{hidden.length}</button
						>
					</LqHoverCard.Target>
					<LqHoverCard.Dropdown padding="sm" shadow="sm" width="max-content">
						<ul class="lq-pillcell-hidden" aria-hidden="true">
							{#each hidden as label}
								<li><LqPill text={label} /></li>
							{/each}
						</ul>
					</LqHoverCard.Dropdown>
				</LqHoverCard>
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

<style>
	/* Clips the measuring copy, which may be wider than the cell. `width: 0`
	   with `min-width: 100%` fills the cell without asking for the pills'
	   width, so in a table the column's width decides how many pills show,
	   not the other way round. */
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
		gap: 6px;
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

	.lq-pillcell :global(.lq-pillcell-more-wrap) {
		flex: none;
	}
	.lq-pillcell-more {
		all: unset;
		box-sizing: border-box;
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
		cursor: default;
	}
	/* Drawn inside the pill: the row clips anything outside it. */
	.lq-pillcell-more:focus-visible {
		outline: 2px solid var(--lq-accent, #111114);
		outline-offset: -2px;
	}

	.lq-pillcell-hidden {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--lq-space-1, 4px);
		margin: 0;
		padding: 0;
		list-style: none;
		font-family: var(--lq-font-sans, inherit);
	}

	/* Laid out at full size whatever the cell's width, so each pill measures
	   at its natural width. */
	.lq-pillcell-measure {
		position: absolute;
		top: 0;
		left: 0;
		width: max-content;
		display: flex;
		gap: 6px;
		visibility: hidden;
		pointer-events: none;
		white-space: nowrap;
	}
	.lq-pillcell-measure > :global(*) {
		flex: none;
	}
</style>

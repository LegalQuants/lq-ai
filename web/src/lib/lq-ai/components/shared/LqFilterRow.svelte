<script lang="ts">
	/**
	 * LqFilterRow — the row of filter dropdowns under a list's search box
	 * (C42). A labelled group, so a screen reader hears "Filter matters" when
	 * it enters the row; the dropdowns are LqFilterSelects in the slot.
	 *
	 *   <LqFilterRow label="Filter matters">
	 *     <LqFilterSelect label="Status" options={statuses} bind:value={status} />
	 *   </LqFilterRow>
	 */
	export let label: string;
	let klass = '';
	export { klass as class };
</script>

<div {...$$restProps} class="lq-filter-row {klass}" role="group" aria-label={label}>
	<slot />
</div>

<style>
	.lq-filter-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--lq-space-2, 8px);
	}
</style>

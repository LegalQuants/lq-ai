<script lang="ts">
	/**
	 * LqTable.Head — the `<thead>`. `hidden` keeps the header row for screen
	 * readers but draws nothing, for a list whose board shows no column
	 * headings (Skills, Saved prompts): the cells still get their headers.
	 */
	export let hidden = false;
	let klass = '';
	export { klass as class };
</script>

<thead {...$$restProps} class="lq-table-head {klass}" class:lq-table-head-hidden={hidden}>
	<slot />
</thead>

<style>
	/* The row stays in the table's layout, so each column keeps its header
	   and a heading's `width` still sizes its column; only the cells' height
	   and paint go. */
	thead.lq-table-head-hidden :global(tr > th) {
		height: 0;
		padding-block: 0;
		border: 0;
		line-height: 0;
		overflow: hidden;
		white-space: nowrap;
		clip-path: inset(50%);
	}
</style>

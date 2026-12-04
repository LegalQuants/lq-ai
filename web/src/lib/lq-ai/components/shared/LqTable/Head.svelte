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
	.lq-table-head-hidden :global(tr) {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
		border: 0;
	}
</style>

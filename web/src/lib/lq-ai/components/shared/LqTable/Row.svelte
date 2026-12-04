<script lang="ts">
	/**
	 * LqTable.Row — a `<tr>`. `selected` marks the row whose details the right
	 * sidebar shows: it takes the selected tone and `aria-current="true"`, the
	 * attribute a plain table row may carry (`aria-selected` belongs to grids).
	 * The row itself is not clickable; put the link or button in a cell.
	 */
	export let selected = false;
	let klass = '';
	export { klass as class };
</script>

<tr
	{...$$restProps}
	class="lq-table-row {klass}"
	class:lq-table-row-selected={selected}
	aria-current={selected ? 'true' : undefined}
>
	<slot />
</tr>

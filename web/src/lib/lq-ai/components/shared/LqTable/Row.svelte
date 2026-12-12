<script lang="ts">
	/**
	 * LqTable.Row — a `<tr>`. `selected` marks the row whose details the right
	 * sidebar shows: it takes the selected tone and `aria-current="true"`, the
	 * attribute a plain table row may carry (`aria-selected` belongs to grids).
	 *
	 * A `<tr>` is not focusable, so a screen reader may never announce its
	 * `aria-current`. The page MUST also mark the control in the row that
	 * selects it: `aria-current="true"` on its link, or `aria-pressed="true"`
	 * on its button. The row itself is not clickable; put that link or button
	 * in a cell.
	 */
	export let selected = false;
	let klass = '';
	export { klass as class };
</script>

<tr {...$$restProps} class={klass || undefined} aria-current={selected ? 'true' : undefined}>
	<slot />
</tr>

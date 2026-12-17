<script lang="ts">
	/**
	 * LqTable.Th — a header cell, always with a `scope`: `col` (the default)
	 * in the header row, `row` for the body cell that names its row.
	 * `width` fixes a column's width from its heading ("90px", "30%"); a
	 * column of pills needs one.
	 */
	import type { LqTableAlign, LqTableScope } from '../types';

	export let scope: LqTableScope = 'col';
	export let align: LqTableAlign = 'start';
	export let width: string | undefined = undefined;
	let klass = '';
	export { klass as class };
</script>

<th {...$$restProps} {scope} class={klass || undefined} style:width style:text-align={align}>
	<slot />
</th>

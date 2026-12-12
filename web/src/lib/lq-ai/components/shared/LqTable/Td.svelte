<script lang="ts">
	/** LqTable.Td — a data cell. `align: "end"` for dates and counts. */
	import type { LqTableAlign } from '../types';

	export let align: LqTableAlign = 'start';
	let klass = '';
	export { klass as class };
</script>

<td {...$$restProps} class={klass || undefined} style:text-align={align}>
	<slot />
</td>

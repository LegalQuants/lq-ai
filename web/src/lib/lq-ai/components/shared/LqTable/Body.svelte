<script lang="ts">
	/** LqTable.Body — the `<tbody>`; its rows take the hover and selected tones. */
	let klass = '';
	export { klass as class };
</script>

<tbody {...$$restProps} class={klass || undefined}>
	<slot />
</tbody>

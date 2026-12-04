<script lang="ts">
	/**
	 * LqListCount — the count under a list (C24): "12 matters". A polite
	 * status region, so a screen reader hears the new count when a search or a
	 * filter changes it (live regions speak changes, not the first render).
	 * `plural` defaults to `noun` + "s".
	 */
	import { countLabel } from './listPattern';

	export let count: number;
	export let noun: string;
	export let plural: string | undefined = undefined;
	let klass = '';
	export { klass as class };

	$: text = countLabel(count, noun, plural);
</script>

<p {...$$restProps} class="lq-list-count {klass}" role="status" aria-atomic="true">{text}</p>

<style>
	.lq-list-count {
		margin: 0;
		font-size: 12.5px;
		color: var(--lq-text-tertiary, #65676f);
	}
</style>

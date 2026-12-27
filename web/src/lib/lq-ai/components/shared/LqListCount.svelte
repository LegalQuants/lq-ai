<script lang="ts">
	/**
	 * LqListCount — the count under a list (C24): "12 matters", or with
	 * `total` "100 of 340 matters" for a page that loads more as it scrolls.
	 * `noun` is singular; `plural` defaults to `noun` + "s" (the same words
	 * LqPillCell uses, through `countLabel`).
	 *
	 * A polite status region, so a screen reader hears the new count when a
	 * search or a filter changes it. Live regions speak changes, not their
	 * first render: keep this mounted while the list reloads (do not put it
	 * inside an `{#if loading}` branch), or the new count is never announced.
	 */
	import { countLabel } from './listPattern';

	export let count: number;
	export let noun: string;
	export let plural: string | undefined = undefined;
	export let total: number | undefined = undefined;
	let klass = '';
	export { klass as class };

	$: text = countLabel(count, noun, plural, total);
</script>

<p {...$$restProps} class="lq-list-count {klass}" role="status" aria-atomic="true">{text}</p>

<style>
	.lq-list-count {
		margin: 0;
		font-size: 12.5px;
		color: var(--lq-text-tertiary, #65676f);
	}
</style>

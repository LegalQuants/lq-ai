<script lang="ts">
	/**
	 * A short date in a Knowledge table ("20 Oct", "Today") that still gives
	 * the full date and time: a `<time datetime>` whose visible text is the
	 * short form and whose full form is visually hidden (read by screen
	 * readers) and in a title (shown on hover). Interface-redesign P2.5.
	 */
	import { fullDateTime } from '$lib/lq-ai/knowledge/knowledgeList';

	export let iso: string;
	/** The visible short text. */
	export let label: string;
	let klass = '';
	export { klass as class };
</script>

<time {...$$restProps} class="lq-kdate {klass}" datetime={iso} title={fullDateTime(iso)}
	><span aria-hidden="true">{label}</span><span class="lq-kdate-full">{fullDateTime(iso)}</span
	></time
>

<style>
	.lq-kdate {
		color: var(--lq-text-tertiary);
		white-space: nowrap;
	}
	.lq-kdate-full {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
</style>

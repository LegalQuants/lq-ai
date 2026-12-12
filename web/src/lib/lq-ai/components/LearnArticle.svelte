<script lang="ts">
	/**
	 * The frame of a Learn article (interface-redesign Stage 2, P2.9): the
	 * article itself and its "On this page" contents list.
	 *
	 * On wide screens (1280 px and up, where the shell's right sidebar is a
	 * column) the list sits beside the article at the right and stays in view
	 * while the article scrolls. On narrower screens it comes first, above the
	 * article, collapsed. It is one element in both cases, early in the reading order, so
	 * a keyboard user reaches it before the first section.
	 */
	import OnThisPage from './OnThisPage.svelte';
	import type { PageSection } from '../onThisPage';

	export let sections: PageSection[];
	/** The article column's widest size in px (main's width for this page). */
	export let maxWidth = 800;
</script>

<div class="lq-learn-article" style="--lq-learn-article-max: {maxWidth}px">
	<div class="lq-learn-article-contents">
		<OnThisPage {sections} />
	</div>
	<div class="lq-learn-article-body">
		<slot />
	</div>
</div>

<style>
	.lq-learn-article {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-6);
		min-width: 0;
	}
	.lq-learn-article-contents,
	.lq-learn-article-body {
		box-sizing: border-box;
		width: 100%;
		min-width: 0;
		max-width: var(--lq-learn-article-max);
		margin: 0 auto;
	}
	.lq-learn-article-contents {
		padding: var(--lq-space-3);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		background: var(--lq-canvas);
	}
	/* A heading reached from the contents list keeps a little room above it. */
	.lq-learn-article-body :global([id^='learn-']) {
		scroll-margin-top: var(--lq-space-6);
	}
	/* 1280 px: WIDE_QUERY in onThisPage.ts, the shell's right-sidebar breakpoint. */
	@media (min-width: 1280px) {
		.lq-learn-article {
			display: grid;
			/* 240 px: the contents column, narrower than the 340 px shell sidebar. */
			grid-template-columns: minmax(0, var(--lq-learn-article-max)) 240px;
			column-gap: var(--lq-space-8);
			justify-content: center;
			align-items: start;
		}
		.lq-learn-article-contents {
			grid-column: 2;
			grid-row: 1;
			position: sticky;
			top: var(--lq-space-6);
			/* The scrolling area's height less the 52 px page header and the room above and below. */
			max-height: calc(100vh - 52px - var(--lq-space-6) * 2);
			overflow-y: auto;
			width: auto;
			margin: 0;
			padding: 0;
			border: 0;
			background: transparent;
		}
		.lq-learn-article-body {
			grid-column: 1;
			grid-row: 1;
			margin: 0;
		}
	}
</style>

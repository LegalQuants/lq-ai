<script lang="ts">
	/**
	 * The Customise page (interface-redesign P2.4a; C8, C21; boards #09, #13,
	 * #15, #21), rendered by `routes/lq-ai/(customise)/+layout.svelte` around
	 * every Customise page.
	 *
	 * On the four list pages it owns the page's column and puts the tab row at
	 * its top: one pill per area, the current one filled. The column is the
	 * one the board draws: the full main column for Skills (#09), a centred
	 * 960 px column for the others. The list page renders into it and sets no
	 * width, side padding or top padding of its own. On a list page's
	 * sub-pages (a skill, a knowledge base, the generator) there is no tab row
	 * and no column (the wrapper is a plain block): they carry a breadcrumb
	 * instead (#10, #11, #14, #16) and keep their own layout.
	 *
	 * The tabs are links (each area is its own address), so the row is a
	 * navigation landmark with `aria-current`, not an ARIA tab list. Tabs come
	 * from `CUSTOMISE_TABS` in `../nav.ts`; a further tab is added there.
	 */
	import { CUSTOMISE_TABS, customiseListTabFor } from '../nav';

	/** The current page; on a tab's list page the tab row shows, that tab current. */
	export let pathname: string;

	$: current = customiseListTabFor(pathname);
</script>

<!--
	The page is rendered once, outside any branch, so moving between a list
	page and its sub-pages only toggles the tab row and the column class; it
	never re-creates the page below them. Off a list page the wrapper is a
	plain block with no class.
-->
<div
	class:lq-customise-column={current !== null}
	class:lq-customise-column-centred={current?.column === 'centred'}
	data-testid={current ? 'lq-customise-column' : undefined}
>
	{#if current}
		<nav class="lq-customise-tabs" aria-label="Customise sections" data-testid="lq-customise-tabs">
			{#each CUSTOMISE_TABS as tab (tab.id)}
				<a
					class="lq-customise-tab"
					class:lq-customise-tab-current={current.id === tab.id}
					href={tab.route}
					aria-current={current.id === tab.id ? 'page' : undefined}
					data-customise-tab={tab.id}>{tab.label}</a
				>
			{/each}
		</nav>
	{/if}
	<slot />
</div>

<style>
	/* #09: 20 px above, 28 px at the sides of the main column; 16 px between the tabs and the page. */
	.lq-customise-column {
		box-sizing: border-box;
		width: 100%;
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-4);
		padding: var(--lq-space-5) calc(var(--lq-space-6) + var(--lq-space-1)) var(--lq-space-6);
	}
	/* #13, #15, #21: a 960 px column centred in 32 px side margins. */
	.lq-customise-column-centred {
		max-width: calc(960px + 2 * var(--lq-space-8));
		margin: 0 auto;
		padding-inline: var(--lq-space-8);
	}
	@media (max-width: 640px) {
		.lq-customise-column,
		.lq-customise-column-centred {
			padding-inline: var(--lq-space-4);
		}
	}
	/* Pills wrap onto a second line on a narrow screen rather than scroll out of sight. */
	.lq-customise-tabs {
		display: flex;
		flex-wrap: wrap;
		gap: var(--lq-space-1);
	}
	.lq-customise-tab {
		height: 34px;
		box-sizing: border-box;
		display: inline-flex;
		align-items: center;
		padding: 0 var(--lq-space-4);
		border-radius: var(--lq-radius-pill);
		font-size: 13.5px;
		color: var(--lq-text-secondary);
		text-decoration: none;
		white-space: nowrap;
		transition:
			color 0.12s,
			background 0.12s;
	}
	.lq-customise-tab:hover {
		color: var(--lq-text);
		background: var(--lq-surface-hover);
	}
	.lq-customise-tab:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-customise-tab-current,
	.lq-customise-tab-current:hover {
		font-weight: 600;
		background: var(--lq-accent);
		color: var(--lq-on-accent);
	}
</style>

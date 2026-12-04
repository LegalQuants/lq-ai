<script lang="ts">
	/**
	 * The Customise page's tab row (interface-redesign P2.4a; C8, C21; boards
	 * #09, #13, #15, #21): one pill per area, the current one filled.
	 * Rendered by `routes/lq-ai/(customise)/+layout.svelte` over every
	 * Customise page; it shows only on the four list pages, whose sub-pages
	 * carry a breadcrumb instead (#10, #11, #14, #16).
	 *
	 * The row sits in the column its board draws: the full main column for
	 * Skills (#09), a centred 960 px column for the others. The page below
	 * owns its own column and top spacing.
	 *
	 * The tabs are links (each area is its own address), so this is a
	 * navigation landmark with `aria-current`, not an ARIA tab list. Tabs come
	 * from `CUSTOMISE_TABS` in `../nav.ts`; a further tab is added there.
	 */
	import { CUSTOMISE_TABS, customiseListTabFor } from '../nav';

	/** The current page; the row shows on a tab's list page, with that tab current. */
	export let pathname: string;

	$: current = customiseListTabFor(pathname);
</script>

{#if current}
	<div
		class="lq-customise-tabs-row"
		class:lq-customise-tabs-row-centred={current.column === 'centred'}
	>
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
	</div>
{/if}

<style>
	/* #09: 20 px above, 28 px at the sides of the main column. */
	.lq-customise-tabs-row {
		box-sizing: border-box;
		width: 100%;
		padding: var(--lq-space-5) calc(var(--lq-space-6) + var(--lq-space-1)) 0;
	}
	/* #13, #15, #21: a 960 px column centred in 32 px side margins. */
	.lq-customise-tabs-row-centred {
		max-width: calc(960px + 2 * var(--lq-space-8));
		margin: 0 auto;
		padding-inline: var(--lq-space-8);
	}
	@media (max-width: 640px) {
		.lq-customise-tabs-row,
		.lq-customise-tabs-row-centred {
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

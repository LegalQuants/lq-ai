<script lang="ts">
	/**
	 * Admin's own navigation (C54; ADR 0045 §6; boards #38 to #44, #50).
	 *
	 * Shown by `ShellSidebar` in place of the main rows on Admin pages, for the
	 * people who may see the Admin row (`showsAdminNavigation` in `../nav.ts`).
	 * The sidebar keeps its head, its collapse and narrow sheet, and the
	 * attribution at the foot. Rows come from `ADMIN_AREAS`; this component
	 * decides nothing about who may see them.
	 *
	 * Not built: the boards' red dot on an area with a problem (it would need
	 * status requests from the sidebar on every Admin page), and Admin › Labs
	 * (no route or api yet).
	 */
	import { IconArrowLeft, IconLayoutDashboard } from '@tabler/icons-svelte';
	import { ADMIN_AREA_ICONS as ICONS } from '../admin/icons';
	import { ADMIN_AREAS, ADMIN_OVERVIEW_ROUTE, activeAdminEntryFor } from '../nav';

	export let pathname: string;

	$: active = activeAdminEntryFor(pathname);
</script>

<nav class="lq-admin-nav" aria-labelledby="lq-admin-nav-label" data-testid="lq-admin-nav">
	<a class="lq-admin-nav-row lq-admin-nav-back" href="/lq-ai" data-testid="lq-admin-nav-back">
		<IconArrowLeft size={16} stroke={1.75} aria-hidden="true" />
		<span class="lq-admin-nav-label-text">Back to LQ.AI</span>
	</a>
	<p class="lq-admin-nav-heading" id="lq-admin-nav-label">Admin</p>
	<ul class="lq-admin-nav-list">
		<li>
			<a
				class="lq-admin-nav-row"
				class:lq-admin-nav-current={active === 'overview'}
				href={ADMIN_OVERVIEW_ROUTE}
				aria-current={active === 'overview' ? 'page' : undefined}
				data-admin-nav-id="overview"
			>
				<IconLayoutDashboard size={16} stroke={1.75} aria-hidden="true" />
				<span class="lq-admin-nav-label-text">Overview</span>
			</a>
		</li>
		{#each ADMIN_AREAS as area (area.id)}
			<li>
				<a
					class="lq-admin-nav-row"
					class:lq-admin-nav-current={active === area.id}
					href={area.route}
					aria-current={active === area.id ? 'page' : undefined}
					data-admin-nav-id={area.id}
				>
					<svelte:component this={ICONS[area.id]} size={16} stroke={1.75} aria-hidden="true" />
					<span class="lq-admin-nav-label-text">{area.label}</span>
				</a>
			</li>
		{/each}
	</ul>
</nav>

<style>
	.lq-admin-nav {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: var(--lq-space-1) 10px var(--lq-space-3);
	}
	.lq-admin-nav-heading {
		margin: var(--lq-space-3) 0 var(--lq-space-1);
		padding: 0 10px;
		font-size: 12px;
		font-weight: 600;
		/* Secondary, as the main sidebar's labels: tertiary fails 4.5:1 at 12 px on --lq-inset. */
		color: var(--lq-text-secondary);
	}
	.lq-admin-nav-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.lq-admin-nav-row {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 32px;
		padding: 0 10px;
		border-radius: var(--lq-radius-pill);
		color: var(--lq-text-secondary);
		font-size: 13.5px;
		text-decoration: none;
	}
	.lq-admin-nav-row :global(svg) {
		flex: none;
	}
	.lq-admin-nav-row:hover {
		background: var(--lq-surface-hover);
		color: var(--lq-text);
	}
	.lq-admin-nav-row:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-admin-nav-current {
		background: var(--lq-selected);
		color: var(--lq-text);
		font-weight: 600;
	}
	.lq-admin-nav-label-text {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>

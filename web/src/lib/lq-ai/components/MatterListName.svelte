<script lang="ts">
	/**
	 * The Matter cell of All matters (board #06, P2.3): the name as the row's link, the
	 * description under it, and the governance marks the matter card carried before the redesign:
	 * Privileged with its lock, the tier floor, and Archived.
	 */
	import type { Project } from '../types';
	import { matterHref, tierFloorLabel } from '../matters/mattersList';
	import TrustPill from './TrustPill.svelte';

	export let matter: Project;

	$: tier = tierFloorLabel(matter.minimum_inference_tier);
	$: archived = !!matter.archived_at;
</script>

<div class="lq-matter-name">
	<a
		class="lq-matter-link"
		href={matterHref(matter.id)}
		title={matter.name}
		data-testid="lq-ai-matter-link">{matter.name}</a
	>
	{#if matter.description}
		<span class="lq-matter-desc" title={matter.description}>{matter.description}</span>
	{/if}
	{#if matter.privileged || tier || archived}
		<span class="lq-matter-marks">
			{#if matter.privileged}
				<TrustPill variant="secure" tone="slate" lock label="Privileged" />
			{/if}
			{#if tier}
				<TrustPill variant="tier" label={tier} />
			{/if}
			{#if archived}
				<TrustPill variant="warn" label="Archived" />
			{/if}
		</span>
	{/if}
</div>

<style>
	.lq-matter-name {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.lq-matter-link {
		font-size: 14px;
		font-weight: 600;
		color: var(--lq-text);
		text-decoration: none;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		border-radius: var(--lq-radius-input);
	}
	.lq-matter-link:hover {
		text-decoration: underline;
	}
	.lq-matter-link:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-matter-desc {
		font-size: 12.5px;
		color: var(--lq-text-secondary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.lq-matter-marks {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 4px;
	}
</style>

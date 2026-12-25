<script lang="ts">
	/**
	 * The Playbooks list below its search row (board #15; interface redesign
	 * P2.6): loading, a failed load, an empty list, no match for the search, or
	 * the table, then the count. The page owns the loading, the search box and
	 * the execute dialog; this draws what they give it, so a server render
	 * tests the search and the states.
	 */
	import type { Playbook } from '$lib/lq-ai/types';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import LqListCount from '$lib/lq-ai/components/shared/LqListCount.svelte';
	import PlaybookTable from '$lib/lq-ai/components/PlaybookTable.svelte';
	import { filterPlaybooks } from '$lib/lq-ai/playbooks/playbooksList';

	export let playbooks: Playbook[];
	export let query = '';
	export let loading = false;
	export let listError: string | null = null;
	export let userId: string | null = null;
	export let onApply: (playbook: Playbook, opener: HTMLElement) => void;
	export let onClearSearch: () => void;

	$: visiblePlaybooks = filterPlaybooks(playbooks, query);
	$: filtered = visiblePlaybooks.length !== playbooks.length;
</script>

{#if loading}
	<LqText as="p" size="14" tone="secondary" data-testid="lq-playbooks-loading">Loading…</LqText>
{:else if listError}
	<p class="lq-pbl-alert" role="alert" data-testid="lq-playbooks-error">{listError}</p>
{:else if playbooks.length === 0}
	<LqText as="p" size="14" tone="secondary" data-testid="lq-playbooks-empty">
		No playbooks available yet.
	</LqText>
{:else if visiblePlaybooks.length === 0}
	<LqText as="p" size="14" tone="secondary" data-testid="lq-playbooks-empty-filtered">
		No playbooks match.
		<button type="button" class="lq-pbl-inline" on:click={onClearSearch}>Clear search</button>
	</LqText>
{:else}
	<PlaybookTable playbooks={visiblePlaybooks} {userId} {onApply} />
{/if}
<!-- No count while loading or after a failed load: nothing is known. -->
{#if !loading && !listError && playbooks.length > 0}
	<LqListCount
		count={visiblePlaybooks.length}
		noun="playbook"
		total={filtered ? playbooks.length : undefined}
	/>
{/if}

<style>
	.lq-pbl-alert {
		margin: 0;
		padding: var(--lq-space-3);
		border: 1px solid var(--lq-error-border);
		border-radius: var(--lq-radius-input);
		background: var(--lq-error-bg);
		color: var(--lq-error-text);
		font-size: 14px;
	}
	.lq-pbl-inline {
		all: unset;
		cursor: pointer;
		text-decoration: underline;
		color: var(--lq-text);
		border-radius: var(--lq-radius-input);
	}
	.lq-pbl-inline:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
</style>

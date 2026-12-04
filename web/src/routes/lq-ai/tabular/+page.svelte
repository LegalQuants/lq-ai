<script lang="ts">
	import { onMount } from 'svelte';

	import { listTabularExecutions } from '$lib/lq-ai/api/tabular';
	import { LQAIApiError } from '$lib/lq-ai/api/client';
	import type { TabularExecutionSummary } from '$lib/lq-ai/types';

	import { sortTabularExecutionsByCreatedDesc } from './page-helpers';
	import RunsTable from './RunsTable.svelte';
	import { usePageShell } from '$lib/lq-ai/rightSidebar';

	let executions: TabularExecutionSummary[] = [];
	let loading = false;
	let listError: string | null = null;

	async function load(): Promise<void> {
		loading = true;
		listError = null;
		try {
			const fetched = await listTabularExecutions();
			executions = sortTabularExecutionsByCreatedDesc(fetched);
		} catch (err) {
			listError = err instanceof LQAIApiError ? err.message : 'Failed to load tabular executions.';
		} finally {
			loading = false;
		}
	}

	onMount(load);

	// The title and the main action in the shell header (board #18; S2-2, P2.7).
	usePageShell({
		title: 'Tabular',
		actions: [
			{
				label: 'New tabular review',
				href: '/lq-ai/tabular/new',
				variant: 'primary',
				testId: 'lq-tabular-new-cta'
			}
		]
	});
</script>

<svelte:head>
	<title>Tabular · LQ.AI</title>
</svelte:head>

<section class="lq-tabular-page">
	<div class="lq-tabular-page__intro">
		<p class="lq-tabular-page__subtitle">
			Ask the same questions of many documents at once. Each answer cell links to the passage it
			came from.
		</p>
		<!-- No board draws this link; it stays at the top of the page, where main has it. -->
		<a class="lq-tabular-page__reports" href="/lq-ai/tabular/bulk-ops">Saved reports and memos</a>
	</div>

	{#if loading}
		<div class="lq-tabular-page__state" data-testid="lq-tabular-loading">Loading…</div>
	{:else if listError}
		<div class="lq-tabular-page__error" role="alert" data-testid="lq-tabular-error">
			{listError}
		</div>
	{:else if executions.length === 0}
		<div class="lq-tabular-page__empty" data-testid="lq-tabular-empty">
			<p class="lq-tabular-page__empty-title">No tabular reviews yet.</p>
			<p class="lq-tabular-page__empty-body">
				Start your first one by selecting a set of documents and choosing a column spec — either
				from a saved table-mode skill or by typing the columns inline.
			</p>
		</div>
	{:else}
		<div class="lq-tabular-page__list">
			<RunsTable {executions} />
		</div>
	{/if}
</section>

<style>
	.lq-tabular-page {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-4);
		width: 100%;
		max-width: 960px;
		box-sizing: border-box;
		margin: 0 auto;
		padding: 32px var(--lq-space-8) var(--lq-space-8);
	}
	.lq-tabular-page__intro {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--lq-space-2) var(--lq-space-4);
	}
	.lq-tabular-page__subtitle {
		margin: 0;
		font-size: 14px;
		line-height: 1.5;
		color: var(--lq-text-secondary);
	}
	.lq-tabular-page__reports {
		font-size: 13px;
		color: var(--lq-text);
		text-decoration: underline;
		text-underline-offset: 0.2em;
		white-space: nowrap;
	}
	.lq-tabular-page__reports:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-tabular-page__list {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-4);
		min-width: 0;
	}
	.lq-tabular-page__state,
	.lq-tabular-page__error,
	.lq-tabular-page__empty {
		padding: var(--lq-space-6);
		text-align: center;
		color: var(--lq-text-secondary);
		background: var(--lq-raised);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-list);
	}
	.lq-tabular-page__error {
		color: var(--lq-error);
		background: var(--lq-error-soft);
		border-color: var(--lq-error-border);
	}
	.lq-tabular-page__empty-title {
		margin: 0 0 var(--lq-space-2);
		font-weight: 600;
		color: var(--lq-text);
	}
	.lq-tabular-page__empty-body {
		margin: 0;
	}
	@media (max-width: 640px) {
		.lq-tabular-page {
			padding: var(--lq-space-6) var(--lq-space-4) var(--lq-space-6);
		}
	}
</style>

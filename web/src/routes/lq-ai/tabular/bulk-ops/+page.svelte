<script lang="ts">
	import { onMount } from 'svelte';
	import { listTabularBulkOps } from '$lib/lq-ai/api/tabular';
	import type { TabularBulkOp } from '$lib/lq-ai/types';
	import { usePageShell } from '$lib/lq-ai/rightSidebar';
	let reports: TabularBulkOp[] = [];
	let loading = false;
	let error = '';
	let more = true;
	async function load(): Promise<void> {
		loading = true;
		error = '';
		try {
			const next = await listTabularBulkOps(reports.length);
			reports = [...reports, ...next];
			more = next.length === 50;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Cannot load reports.';
		} finally {
			loading = false;
		}
	}
	onMount(load);

	// The page title in the shell header (interface-redesign S2-2).
	usePageShell({
		title: 'Saved reports and memos',
		breadcrumb: [{ label: 'Tabular', href: '/lq-ai/tabular' }]
	});
</script>

<svelte:head><title>Saved reports and memos · LQ.AI</title></svelte:head>
<!-- No board draws this page: it keeps its content and takes the shell. The
     header's breadcrumb ("Tabular") replaces the back link it had. -->
<section class="reports">
	<p>Draft outputs remain here even when their source review is deleted.</p>
	{#if error}<p role="alert">{error}</p>{/if}
	{#if !loading && reports.length === 0}<p>No saved reports or memos yet.</p>{/if}
	<ul>
		{#each reports as report (report.id)}
			<li>
				<a href={`/lq-ai/tabular/bulk-ops/${report.id}`}>
					{report.kind === 'redline_rows' ? 'Draft revisions' : 'Summary memo'} · {report.params
						.column_name}
				</a>
				· {report.status} · {new Date(report.created_at).toLocaleString()}
			</li>
		{/each}
	</ul>
	{#if more}<button type="button" disabled={loading} on:click={load}
			>{loading ? 'Loading…' : 'Load more'}</button
		>{/if}
</section>

<style>
	.reports {
		padding: 32px var(--lq-space-8) var(--lq-space-8);
		max-width: 960px;
		margin: auto;
		font-size: 14px;
		overflow-wrap: anywhere;
	}
	@media (max-width: 640px) {
		.reports {
			padding: var(--lq-space-6) var(--lq-space-4);
		}
	}
	li {
		margin: 1rem 0;
	}
</style>

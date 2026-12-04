<script lang="ts">
	/**
	 * /lq-ai/matters — All matters (board #06; C24, C41, C42; interface-redesign P2.3).
	 *
	 * One searchable table of the matters the caller can see: Matter (the name, the description
	 * and the governance marks), Contents (files, knowledge bases and skills as count pills) and
	 * Updated. Status asks the api for active or archived matters (`GET /projects`, with
	 * `archived=true` for archived ones), as "Show archived" did; the list is not paginated, so
	 * Search, Access, Privileged and Updated filter it here and the count is exact (see
	 * `matters/mattersList.ts`). "New matter" sits in the page header and opens the same dialog.
	 */
	import { onMount, tick } from 'svelte';
	import { projectsApi } from '$lib/lq-ai/api';
	import type { Project } from '$lib/lq-ai/types';
	import NewMatterModal from '$lib/lq-ai/components/NewMatterModal.svelte';
	import MatterListName from '$lib/lq-ai/components/MatterListName.svelte';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import LqTable from '$lib/lq-ai/components/shared/LqTable';
	import LqSearchRow from '$lib/lq-ai/components/shared/LqSearchRow.svelte';
	import LqFilterRow from '$lib/lq-ai/components/shared/LqFilterRow.svelte';
	import LqFilterSelect from '$lib/lq-ai/components/shared/LqFilterSelect.svelte';
	import LqPillCell from '$lib/lq-ai/components/shared/LqPillCell.svelte';
	import LqListCount from '$lib/lq-ai/components/shared/LqListCount.svelte';
	import { usePageShell } from '$lib/lq-ai/rightSidebar';
	import { UPDATED_ANY, UPDATED_OPTIONS, listDate } from '$lib/lq-ai/lists/updated';
	import {
		ACCESS_ALL,
		ACCESS_OPTIONS,
		PRIVILEGED_ANY,
		PRIVILEGED_OPTIONS,
		STATUS_OPTIONS,
		filterMatters,
		matterContents,
		mattersFiltered,
		statusFrom,
		type MatterStatus
	} from '$lib/lq-ai/matters/mattersList';

	let matters: Project[] = [];
	/** The status the rows on screen belong to. */
	let loadedStatus: MatterStatus = 'active';
	let firstLoad = true;
	let loading = false;
	let error: string | null = null;
	let showNewModal = false;

	let query = '';
	let access = ACCESS_ALL;
	let privileged = PRIVILEGED_ANY;
	let updated = UPDATED_ANY;
	let status: string = 'active';
	let request = 0;
	let now = Date.now();

	/**
	 * Load the matters for `next`. A failed load keeps the rows already shown and puts Status back
	 * to the status they belong to, so the list never shows active matters under "Archived".
	 */
	async function load(next: MatterStatus): Promise<void> {
		const mine = ++request;
		loading = true;
		error = null;
		try {
			const list = await projectsApi.listProjects(next === 'archived' ? { archived: true } : {});
			if (mine !== request) return;
			matters = list;
			loadedStatus = next;
			now = Date.now();
		} catch (e) {
			if (mine !== request) return;
			const what = next === 'archived' ? 'archived matters' : 'matters';
			error = `Couldn't load ${what}: ${e instanceof Error ? e.message : 'unknown error'}`;
			status = loadedStatus;
		} finally {
			if (mine === request) {
				loading = false;
				firstLoad = false;
			}
		}
	}

	function onStatus(value: string): void {
		const next = statusFrom(value);
		if (next !== loadedStatus || error) void load(next);
	}

	onMount(() => void load('active'));

	function openNewModal() {
		showNewModal = true;
	}

	let searchInput: HTMLInputElement | null = null;
	async function clearFilters(): Promise<void> {
		query = '';
		access = ACCESS_ALL;
		privileged = PRIVILEGED_ANY;
		updated = UPDATED_ANY;
		await tick();
		searchInput?.focus();
	}
	onMount(() => {
		searchInput = document.querySelector<HTMLInputElement>('[data-testid="lq-ai-matters-search"]');
	});

	$: filters = { query, access, privileged, updated };
	$: visible = filterMatters(matters, filters, now);
	$: narrowed = mattersFiltered(filters);

	// The page title and its main action in the shell header (S2-2, C48).
	usePageShell({
		title: 'All matters',
		actions: [
			{
				label: 'New matter',
				variant: 'primary',
				onSelect: openNewModal,
				testId: 'lq-ai-new-matter-btn'
			}
		]
	});
</script>

<main class="lq-matters" data-testid="lq-ai-matters">
	<LqSearchRow
		label="Search matters"
		bind:value={query}
		data-testid="lq-ai-matters-search"
	/>

	<LqFilterRow label="Filter matters" class="lq-matters-filters">
		<LqFilterSelect
			label="Access"
			options={ACCESS_OPTIONS}
			bind:value={access}
			data-testid="lq-ai-matters-filter-access"
		/>
		<LqFilterSelect
			label="Privileged"
			options={PRIVILEGED_OPTIONS}
			bind:value={privileged}
			data-testid="lq-ai-matters-filter-privileged"
		/>
		<LqFilterSelect
			label="Updated"
			options={UPDATED_OPTIONS}
			bind:value={updated}
			data-testid="lq-ai-matters-filter-updated"
		/>
		<LqFilterSelect
			label="Status"
			options={STATUS_OPTIONS}
			bind:value={status}
			onValueChange={onStatus}
			disabled={loading}
			data-testid="lq-ai-matters-filter-status"
		/>
	</LqFilterRow>

	{#if error}
		<div class="lq-matters-alert-row">
			<p class="lq-matters-alert" role="alert">{error}</p>
			<button
				type="button"
				class="lq-matters-retry"
				disabled={loading}
				on:click={() => void load(statusFrom(status))}
				data-testid="lq-ai-matters-retry">Retry</button
			>
		</div>
	{/if}

	{#if firstLoad}
		<LqText as="p" size="14" tone="secondary" role="status">Loading matters…</LqText>
	{:else if !error || matters.length > 0}
		{#if matters.length === 0}
			<section class="lq-matters-empty" data-testid="lq-ai-matters-empty">
				<LqText as="p" size="14" tone="secondary">
					{loadedStatus === 'archived' ? 'No archived matters.' : "You don't have any matters yet."}
				</LqText>
				{#if loadedStatus === 'active'}
					<button type="button" class="lq-matters-btn" on:click={openNewModal}>
						Start your first matter
					</button>
				{/if}
			</section>
		{:else if visible.length === 0}
			<LqText as="p" size="14" tone="secondary" data-testid="lq-ai-matters-empty-filtered">
				No {loadedStatus === 'archived' ? 'archived ' : ''}matters match.
				<button type="button" class="lq-matters-clear" on:click={clearFilters}>Clear filters</button>
			</LqText>
		{:else}
			<LqTable
				caption={loadedStatus === 'archived' ? 'Archived matters' : 'Matters'}
				size="sm"
				class="lq-matters-table"
				data-testid="lq-ai-matters-table"
			>
				<LqTable.Head>
					<LqTable.Row>
						<LqTable.Th>Matter</LqTable.Th>
						<LqTable.Th width="320px">Contents</LqTable.Th>
						<LqTable.Th width="104px" align="end">Updated</LqTable.Th>
					</LqTable.Row>
				</LqTable.Head>
				<LqTable.Body>
					{#each visible as matter (matter.id)}
						<LqTable.Row data-testid="lq-ai-matter-row" data-matter-id={matter.id}>
							<LqTable.Th scope="row" class="lq-matters-name-cell">
								<MatterListName {matter} />
							</LqTable.Th>
							<LqTable.Td>
								<LqPillCell
									items={matterContents(matter)}
									noun="item"
									emptyText="Nothing added yet"
								/>
							</LqTable.Td>
							<LqTable.Td align="end">
								<time datetime={matter.updated_at} class="lq-matters-date"
									>{listDate(matter.updated_at, now)}</time
								>
							</LqTable.Td>
						</LqTable.Row>
					{/each}
				</LqTable.Body>
			</LqTable>
		{/if}
	{/if}
	{#if !firstLoad && matters.length > 0}
		<!-- Stays mounted across reloads so the new count is announced. -->
		<LqListCount
			count={visible.length}
			noun={loadedStatus === 'archived' ? 'archived matter' : 'matter'}
			total={narrowed ? matters.length : undefined}
		/>
	{/if}
</main>

{#if showNewModal}
	<NewMatterModal
		onClose={() => (showNewModal = false)}
		onCreated={() => {
			showNewModal = false;
			void load(loadedStatus);
		}}
	/>
{/if}

<style>
	.lq-matters {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: var(--lq-space-6);
		max-width: 1100px;
		margin: 0 auto;
		min-width: 0;
		box-sizing: border-box;
		width: 100%;
	}
	@media (max-width: 640px) {
		.lq-matters {
			padding: var(--lq-space-4);
		}
	}
	.lq-matters :global(.lq-matters-filters) {
		margin-top: -6px;
	}
	/* Fixed layout: Contents and Updated keep their widths and the name takes the rest, ending
	   in an ellipsis; below the table's minimum width the frame scrolls sideways (LqTable). */
	.lq-matters :global(.lq-matters-table .lq-table) {
		table-layout: fixed;
	}
	.lq-matters :global(.lq-matters-name-cell) {
		overflow: hidden;
	}
	.lq-matters-date {
		font-size: 13px;
		color: var(--lq-text-secondary);
		white-space: nowrap;
	}
	.lq-matters-alert-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
	}
	.lq-matters-retry {
		background: transparent;
		color: var(--lq-text);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		padding: 6px 14px;
		font-size: 13px;
		cursor: pointer;
	}
	.lq-matters-retry:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-matters-alert {
		margin: 0;
		padding: var(--lq-space-2) var(--lq-space-3);
		border-radius: var(--lq-radius-input);
		background: var(--lq-error-bg);
		border: 1px solid var(--lq-error-border);
		color: var(--lq-error-text);
		font-size: 13px;
	}
	.lq-matters-empty {
		text-align: center;
		padding: var(--lq-space-8) var(--lq-space-4);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--lq-space-4);
	}
	.lq-matters-btn {
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		border: 0;
		border-radius: var(--lq-radius-pill);
		padding: var(--lq-space-2) var(--lq-space-4);
		cursor: pointer;
		font-weight: 500;
		font-size: 14px;
	}
	.lq-matters-btn:hover {
		opacity: 0.85;
	}
	.lq-matters-clear {
		all: unset;
		cursor: pointer;
		color: var(--lq-accent);
		text-decoration: underline;
		border-radius: var(--lq-radius-input);
	}
	.lq-matters-btn:focus-visible,
	.lq-matters-clear:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
</style>

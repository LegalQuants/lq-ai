<script lang="ts">
	/**
	 * A playbook's result (board #17; C19, C26, C28; interface-redesign P2.6).
	 * The header reads "Customise / Playbooks / <playbook>"; the page shows the
	 * run's status and date, the not-legal-advice note (F4, open: kept as a
	 * neutral note), the four summary counts, the Severity and Outcome filters
	 * with their count, and the positions as a table. Selecting a position
	 * shows its details in the right sidebar (they used to expand in place).
	 *
	 * Loading and polling are as before, line for line: one
	 * `GET /playbook-executions/{id}` (and the playbook once, for its name),
	 * again every 3 seconds until the status is `completed` or `error`. A
	 * failed request stops the polling (it is not rescheduled); the page now
	 * says so instead of still claiming to refresh.
	 */
	import { IconAlertCircle, IconCircleCheck, IconHourglass } from '@tabler/icons-svelte';
	import { onDestroy, onMount, tick } from 'svelte';
	import { page } from '$app/stores';

	import { getPlaybook, getPlaybookExecution } from '$lib/lq-ai/api/playbooks';
	import { LQAIApiError } from '$lib/lq-ai/api/client';
	import PlaybookDisclaimerBanner from '$lib/lq-ai/components/PlaybookDisclaimerBanner.svelte';
	import PlaybookPositionDetails from '$lib/lq-ai/components/PlaybookPositionDetails.svelte';
	import LqTable from '$lib/lq-ai/components/shared/LqTable';
	import LqFilterRow from '$lib/lq-ai/components/shared/LqFilterRow.svelte';
	import LqFilterSelect from '$lib/lq-ai/components/shared/LqFilterSelect.svelte';
	import LqListCount from '$lib/lq-ai/components/shared/LqListCount.svelte';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import { customiseBreadcrumb } from '$lib/lq-ai/nav';
	import type { Playbook, PlaybookExecution, PlaybookPositionResult } from '$lib/lq-ai/types';

	import {
		OUTCOME_FILTER_OPTIONS,
		SEVERITY_FILTER_OPTIONS,
		filterPositions,
		outcomeFilterFrom,
		outcomeLabel,
		positionName,
		resultLoadProblem,
		runningNote,
		severityBars,
		severityFilterFrom,
		severityLabel,
		statusLabel,
		type SeverityFilter,
		type OutcomeFilter
	} from './page-helpers';
	import {
		focusRightSidebar,
		rightSidebarLocation,
		rightSidebarSelected,
		usePageShell
	} from '$lib/lq-ai/rightSidebar';

	let execution: PlaybookExecution | null = null;
	let playbook: Playbook | null = null;
	let loading = true;
	let loadError: string | null = null;

	// Which request failed (see resultLoadProblem): only a failed poll of the run
	// says "Couldn't refresh"; a failed name lookup keeps the fallback title.
	$: problem = resultLoadProblem(loadError, execution !== null, playbook !== null);

	let severityFilter: SeverityFilter = 'all';
	let outcomeFilter: OutcomeFilter = 'all';

	let pollTimer: ReturnType<typeof setTimeout> | null = null;

	$: executionId = $page.params.id;
	$: positions = execution?.results?.positions ?? [];
	$: filteredPositions = filterPositions(positions, severityFilter, outcomeFilter);
	$: summary = execution?.results?.summary ?? {
		matches_standard: 0,
		matches_fallback: 0,
		deviates: 0,
		missing: 0
	};

	async function loadOnce(): Promise<void> {
		if (!executionId) return;
		loadError = null;
		try {
			const exec = await getPlaybookExecution(executionId);
			execution = exec;
			if (playbook === null) {
				playbook = await getPlaybook(exec.playbook_id);
			}
			scheduleNextPoll();
		} catch (err) {
			loadError = err instanceof LQAIApiError ? err.message : 'Failed to load execution.';
		} finally {
			loading = false;
		}
	}

	function scheduleNextPoll(): void {
		if (!execution) return;
		const terminal = execution.status === 'completed' || execution.status === 'error';
		if (terminal) {
			if (pollTimer) clearTimeout(pollTimer);
			pollTimer = null;
			return;
		}
		if (pollTimer) clearTimeout(pollTimer);
		pollTimer = setTimeout(loadOnce, 3000);
	}

	onMount(loadOnce);
	onDestroy(() => {
		if (pollTimer) clearTimeout(pollTimer);
	});

	// The page title in the shell header: "Customise / Playbooks / <name>"
	// (P2.6; board #17 draws "Playbooks / <name> / Result", but there is no
	// page for the playbook for its name to link to, so the name is the title).
	const pageShell = usePageShell();
	$: pageShell.header({
		title: playbook?.name ?? 'Playbook result',
		breadcrumb: customiseBreadcrumb('playbooks')
	});

	// ── The selected position (the right sidebar) ─────────────────────────
	$: location = rightSidebarLocation($page.url.pathname, $page.url.search);
	// Read back from the shell: closing the sidebar drops the selection
	// without telling the page.
	$: selectedId =
		$rightSidebarSelected?.page === location
			? ((($rightSidebarSelected.value.props as { position?: PlaybookPositionResult }).position
					?.position_id as string | undefined) ?? null)
			: null;

	function showDetails(position: PlaybookPositionResult): void {
		pageShell.select(location, {
			label: 'Position',
			component: PlaybookPositionDetails,
			props: { position }
		});
	}

	/** The position whose details were opened: focus goes back to it when they close. */
	let returnFocusId: string | null = null;

	async function toggleDetails(position: PlaybookPositionResult): Promise<void> {
		if (selectedId === position.position_id) {
			returnFocusId = null;
			pageShell.clearSelection();
			return;
		}
		showDetails(position);
		returnFocusId = position.position_id;
		// Focus moves into the details (their close button), as on the Skills
		// list; on a phone the details are a sheet over the page.
		await tick();
		focusRightSidebar();
	}

	function positionButton(id: string): HTMLElement | null {
		if (typeof document === 'undefined') return null;
		return document.querySelector<HTMLElement>(`[data-position-key="${CSS.escape(id)}"]`);
	}

	let destroyed = false;
	const stopFollowing = rightSidebarSelected.subscribe((selected) => {
		if (selected !== null || !returnFocusId) return;
		const id = returnFocusId;
		returnFocusId = null;
		// The sidebar first puts focus on its header toggle; this waits a turn.
		setTimeout(() => {
			if (!destroyed) positionButton(id)?.focus();
		}, 0);
	});
	onDestroy(() => {
		destroyed = true;
		stopFollowing();
	});

	// A filter that hides the selected position drops it (focus stays on the filter).
	$: dropHiddenSelection(filteredPositions);
	function dropHiddenSelection(visible: PlaybookPositionResult[]): void {
		if (!selectedId) return;
		if (!visible.some((p) => p.position_id === selectedId)) {
			returnFocusId = null;
			pageShell.clearSelection();
		}
	}
</script>

<svelte:head>
	<title>Playbook result · LQ.AI</title>
</svelte:head>

<section class="lq-pbx-page" data-testid="lq-pbx-page">
	{#if loading && !execution}
		<LqText as="p" size="14" tone="secondary" data-testid="lq-pbx-loading">Loading…</LqText>
	{:else if loadError && !execution}
		<p class="lq-pbx-alert" role="alert" data-testid="lq-pbx-error">{loadError}</p>
	{:else if execution}
		<p class="lq-pbx-meta" data-status={execution.status}>
			<span class="lq-pbx-status lq-pbx-status--{execution.status}" data-testid="lq-pbx-status"
				>{#if execution.status === 'completed'}<IconCircleCheck
						size={15}
						stroke={2}
						aria-hidden="true"
					/>{:else if execution.status === 'error'}<IconAlertCircle
						size={15}
						stroke={2}
						aria-hidden="true"
					/>{:else}<IconHourglass size={15} stroke={1.75} aria-hidden="true" />{/if}{statusLabel(
					execution.status
				)}</span
			>
			{#if execution.completed_at}
				<span class="lq-pbx-date"
					>· completed <time datetime={execution.completed_at}
						>{new Date(execution.completed_at).toLocaleString()}</time
					></span
				>
			{:else}
				<span class="lq-pbx-date"
					>· started <time datetime={execution.created_at}
						>{new Date(execution.created_at).toLocaleString()}</time
					></span
				>
			{/if}
		</p>

		{#if problem === 'refresh'}
			<!-- A poll of the run failed after it was shown: the polling has stopped (it is
			     not rescheduled), so say so rather than show the page as current. One alert
			     at a time: beside a failed run's own alert this one is a status. -->
			<p
				class="lq-pbx-alert"
				role={execution.status === 'error' ? 'status' : 'alert'}
				data-testid="lq-pbx-refresh-error"
			>
				Couldn't refresh this result: {loadError}
			</p>
		{/if}

		<PlaybookDisclaimerBanner />

		{#if execution.status === 'error'}
			<p class="lq-pbx-alert" role="alert" data-testid="lq-pbx-execution-error">
				Execution failed: {execution.error ?? 'unknown error'}
			</p>
		{:else if execution.status === 'pending' || execution.status === 'running'}
			<p class="lq-pbx-note" data-testid="lq-pbx-running">
				<IconHourglass size={16} stroke={1.75} aria-hidden="true" />{runningNote(
					execution.status,
					loadError !== null
				)}
			</p>
		{:else if execution.status === 'completed' && execution.results}
			<div class="lq-pbx-summary" data-testid="lq-pbx-summary">
				<div class="lq-pbx-tile">
					<span class="lq-pbx-tile-count">{summary.matches_standard}</span>
					<span class="lq-pbx-tile-label">Matches standard</span>
				</div>
				<div class="lq-pbx-tile">
					<span class="lq-pbx-tile-count">{summary.matches_fallback}</span>
					<span class="lq-pbx-tile-label">Matches fallback</span>
				</div>
				<div class="lq-pbx-tile">
					<span class="lq-pbx-tile-count">{summary.deviates}</span>
					<span class="lq-pbx-tile-label">Deviates</span>
				</div>
				<div class="lq-pbx-tile">
					<span class="lq-pbx-tile-count">{summary.missing}</span>
					<span class="lq-pbx-tile-label">Missing</span>
				</div>
			</div>

			<div class="lq-pbx-filters" data-testid="lq-pbx-filters">
				<LqFilterRow label="Filter positions">
					<LqFilterSelect
						label="Severity"
						options={SEVERITY_FILTER_OPTIONS}
						value={severityFilter}
						onValueChange={(v) => (severityFilter = severityFilterFrom(v))}
						data-testid="lq-pbx-filter-severity"
					/>
					<LqFilterSelect
						label="Outcome"
						options={OUTCOME_FILTER_OPTIONS}
						value={outcomeFilter}
						onValueChange={(v) => (outcomeFilter = outcomeFilterFrom(v))}
						data-testid="lq-pbx-filter-outcome"
					/>
				</LqFilterRow>
				<LqListCount
					class="lq-pbx-count"
					count={filteredPositions.length}
					noun="position"
					total={positions.length}
					data-testid="lq-pbx-count"
				/>
			</div>

			{#if positions.length > 0 && filteredPositions.length === 0}
				<LqText as="p" size="14" tone="secondary" data-testid="lq-pbx-empty-filtered"
					>No positions match these filters.</LqText
				>
			{:else}
				<!-- Below about 560 px the frame scrolls sideways and becomes a focusable
				     region named "Playbook positions" (LqTable). -->
				<LqTable caption="Playbook positions" size="sm" minWidth="560px" data-testid="lq-pbx-table">
					<LqTable.Head>
						<LqTable.Row>
							<LqTable.Th width="120px">Severity</LqTable.Th>
							<LqTable.Th>Position</LqTable.Th>
							<LqTable.Th width="160px">Outcome</LqTable.Th>
							<LqTable.Th width="90px" align="end">Citations</LqTable.Th>
						</LqTable.Row>
					</LqTable.Head>
					<LqTable.Body>
						{#each filteredPositions as pos (pos.position_id)}
							{@const selected = selectedId === pos.position_id}
							<LqTable.Row
								{selected}
								data-testid="lq-pbx-row"
								data-position-id={pos.position_id}
							>
								<LqTable.Td>
									<span class="lq-pbx-sev" data-severity={pos.severity_if_missing}
										><span class="lq-pbx-bars" aria-hidden="true"
											>{#each [1, 2, 3, 4] as n (n)}<span
													class="lq-pbx-bar"
													class:lq-pbx-bar-on={n <= severityBars(pos.severity_if_missing)}
												></span>{/each}</span
										>{severityLabel(pos.severity_if_missing)}</span
									>
								</LqTable.Td>
								<LqTable.Th scope="row" class="lq-pbx-position-cell">
									<button
										type="button"
										class="lq-pbx-position"
										aria-pressed={selected}
										data-position-key={pos.position_id}
										data-testid="lq-pbx-position"
										on:click={() => toggleDetails(pos)}>{positionName(pos)}</button
									>
								</LqTable.Th>
								<LqTable.Td>
									<span class="lq-pbx-outcome" data-verdict={pos.verdict}
										>{outcomeLabel(pos.verdict)}</span
									>
								</LqTable.Td>
								<LqTable.Td align="end">{pos.cited_chunk_ids.length}</LqTable.Td>
							</LqTable.Row>
						{/each}
					</LqTable.Body>
				</LqTable>
			{/if}
		{:else if execution.status === 'completed'}
			<!-- Completed with no results recorded: main showed nothing here. -->
			<LqText as="p" size="14" tone="secondary" data-testid="lq-pbx-no-results"
				>This run finished but recorded no results.</LqText
			>
		{/if}
	{/if}
</section>

<style>
	/* The Customise column the boards draw (#17): 960 px, centred in 32 px margins. */
	.lq-pbx-page {
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-4);
		width: 100%;
		max-width: calc(960px + 2 * var(--lq-space-8));
		margin: 0 auto;
		padding: var(--lq-space-5) var(--lq-space-8) var(--lq-space-6);
		min-width: 0;
	}
	@media (max-width: 640px) {
		.lq-pbx-page {
			padding-inline: var(--lq-space-4);
		}
	}
	.lq-pbx-meta {
		margin: 0;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--lq-space-1) var(--lq-space-2);
		font-size: 13.5px;
		color: var(--lq-text-secondary);
	}
	.lq-pbx-status {
		display: inline-flex;
		align-items: center;
		gap: 6px; /* icon gap as the other status words; not on the scale */
		font-weight: 600;
		color: var(--lq-text);
	}
	/* Red marks errors only (C26): a failed run is one. */
	.lq-pbx-status--error {
		color: var(--lq-error-text);
	}
	.lq-pbx-alert {
		margin: 0;
		padding: var(--lq-space-3);
		border: 1px solid var(--lq-error-border);
		border-radius: var(--lq-radius-input);
		background: var(--lq-error-bg);
		color: var(--lq-error-text);
		font-size: 14px;
		overflow-wrap: break-word;
	}
	.lq-pbx-note {
		margin: 0;
		display: flex;
		align-items: center;
		gap: var(--lq-space-2);
		padding: var(--lq-space-3) var(--lq-space-4);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		background: var(--lq-inset);
		color: var(--lq-text-secondary);
		font-size: 14px;
	}
	.lq-pbx-summary {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: var(--lq-space-3);
	}
	.lq-pbx-tile {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: var(--lq-space-3) var(--lq-space-4);
		background: var(--lq-inset);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-tile);
	}
	.lq-pbx-tile-count {
		font-size: 22px;
		font-weight: 600;
		color: var(--lq-text);
	}
	.lq-pbx-tile-label {
		font-size: 12.5px;
		color: var(--lq-text-secondary);
	}
	@media (max-width: 640px) {
		.lq-pbx-summary {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	.lq-pbx-filters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--lq-space-2) var(--lq-space-4);
	}
	.lq-pbx-sev {
		display: inline-flex;
		align-items: center;
		gap: var(--lq-space-2);
		white-space: nowrap;
	}
	.lq-pbx-bars {
		display: inline-flex;
		align-items: flex-end;
		gap: 2px; /* the board's bar gap; not on the scale */
		height: 12px;
	}
	.lq-pbx-bar {
		width: 3px; /* bar width from the board */
		border-radius: var(--lq-radius-pill);
		background: var(--lq-border-strong);
	}
	.lq-pbx-bar:nth-child(1) {
		height: 4px;
	}
	.lq-pbx-bar:nth-child(2) {
		height: 7px;
	}
	.lq-pbx-bar:nth-child(3) {
		height: 10px;
	}
	.lq-pbx-bar:nth-child(4) {
		height: 12px;
	}
	.lq-pbx-bar-on {
		background: var(--lq-text);
	}
	/* Break between words; a word longer than the column widens it and the
	   frame scrolls, rather than the word breaking mid-way. */
	:global(.lq-pbx-position-cell) {
		overflow-wrap: break-word;
	}
	.lq-pbx-position {
		all: unset;
		box-sizing: border-box;
		cursor: pointer;
		font-size: 14px;
		font-weight: 600;
		color: var(--lq-text);
		border-radius: var(--lq-radius-input);
	}
	.lq-pbx-position:hover {
		text-decoration: underline;
	}
	.lq-pbx-position:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-pbx-outcome {
		color: var(--lq-text);
		white-space: nowrap;
	}
</style>

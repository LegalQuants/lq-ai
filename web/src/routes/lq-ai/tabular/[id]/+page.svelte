<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';

	import {
		getTabularExecution,
		cancelTabularExecution,
		exportTabularExecution,
		previewTabularBulkOpCost,
		createTabularBulkOp
	} from '$lib/lq-ai/api/tabular';
	import { LQAIApiError } from '$lib/lq-ai/api/client';
	import { listSkills, getInputs } from '$lib/lq-ai/api/skills';
	import SkillInputForm from '$lib/lq-ai/components/SkillInputForm.svelte';
	import BulkDraftContent from '$lib/lq-ai/components/BulkDraftContent.svelte';
	import { flattenSkillInputs } from '$lib/lq-ai/chat/skillInputs';
	import type { SkillSummary, SkillInputDef } from '$lib/lq-ai/types';
	import TabularGrid from '$lib/lq-ai/components/TabularGrid.svelte';
	import TabularEnsembleHaltNotice from '$lib/lq-ai/components/TabularEnsembleHaltNotice.svelte';
	import TabularCitationModal from '$lib/lq-ai/components/TabularCitationModal.svelte';
	import type {
		TabularBulkOpKind,
		TabularBulkOpPreviewResponse,
		TabularCellResult,
		TabularExecution
	} from '$lib/lq-ai/types';

	import {
		isTerminalStatus,
		progressFraction,
		formatProgress,
		formatReportedExtractionCost,
		bulkOpKindLabel,
		bulkOpStatusSummary,
		bulkOpItemHeading,
		hasActiveBulkOp,
		TABULAR_POLL_INTERVAL_MS
	} from './page-helpers';
	import { formatTabularStatus, formatCostUsd, skillNameDisplay } from '../page-helpers';
	import { requiresCostConfirmation } from '../new/page-helpers';
	import { usePageShell } from '$lib/lq-ai/rightSidebar';

	let execution: TabularExecution | null = null;
	let loading = true;
	let loadError: string | null = null;
	let pollTimer: ReturnType<typeof setTimeout> | null = null;
	let cancelling = false;

	// Citation modal state.
	interface OpenCellState {
		documentName: string;
		columnName: string;
		cell: TabularCellResult;
	}
	let openCell: OpenCellState | null = null;

	$: executionId = $page.params.id;
	$: docCount = execution?.document_ids.length ?? 0;
	$: colCount = execution?.columns.length ?? 0;
	$: fraction = execution
		? progressFraction(execution.status, execution.results, docCount, colCount)
		: 0;
	// Map document_id -> document_name. Primary source: the parallel
	// `document_names` array on the execution (populated at every
	// response build by joining documents → files.filename) so the
	// grid renders human-readable headers from the moment the
	// execution is created, before any row is written. Falls back to
	// row.document_name (worker-written) for older executions that
	// pre-date the document_names field.
	$: documentNameById = (() => {
		const m: Record<string, string> = {};
		if (execution?.document_ids && execution?.document_names) {
			const ids = execution.document_ids;
			const names = execution.document_names;
			for (let i = 0; i < ids.length; i++) {
				if (names[i]) m[ids[i]] = names[i];
			}
		}
		for (const row of execution?.results?.rows ?? []) {
			if (!m[row.document_id]) m[row.document_id] = row.document_name;
		}
		return m;
	})();

	async function loadOnce(): Promise<void> {
		if (!executionId) return;
		loadError = null;
		try {
			const exec = await getTabularExecution(executionId);
			execution = exec;
			scheduleNextPoll();
		} catch (err) {
			loadError = err instanceof LQAIApiError ? err.message : 'Failed to load tabular execution.';
		} finally {
			loading = false;
		}
	}

	function scheduleNextPoll(): void {
		if (!execution) return;
		// Keep polling while the execution runs OR any bulk op is
		// non-terminal — the detail response's `bulk_ops` array is the
		// bulk-op read-side (DE-304 / ADR 0040 D2).
		if (isTerminalStatus(execution.status) && !hasActiveBulkOp(execution.bulk_ops)) {
			if (pollTimer) {
				clearTimeout(pollTimer);
				pollTimer = null;
			}
			return;
		}
		if (pollTimer) clearTimeout(pollTimer);
		pollTimer = setTimeout(loadOnce, TABULAR_POLL_INTERVAL_MS);
	}

	async function cancelRun(): Promise<void> {
		if (!execution || isTerminalStatus(execution.status)) return;
		cancelling = true;
		try {
			execution = await cancelTabularExecution(execution.id);
		} catch (err) {
			loadError = err instanceof LQAIApiError ? err.message : 'Failed to cancel.';
		} finally {
			cancelling = false;
		}
	}

	function handleCellOpen(
		event: CustomEvent<{
			documentId: string;
			documentName: string;
			columnName: string;
			cell: TabularCellResult | undefined;
		}>
	): void {
		const { documentName, columnName, cell } = event.detail;
		if (!cell) return;
		openCell = { documentName, columnName, cell };
	}

	function closeCellModal(): void {
		openCell = null;
	}

	// M3-C4a — XLSX / CSV export.
	let exportingFormat: 'xlsx' | 'csv' | null = null;
	let exportError: string | null = null;

	async function handleExport(format: 'xlsx' | 'csv'): Promise<void> {
		if (!executionId || exportingFormat) return;
		exportingFormat = format;
		exportError = null;
		try {
			const { blob, filename } = await exportTabularExecution(executionId, format);
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = filename;
			document.body.appendChild(a);
			a.click();
			a.remove();
			URL.revokeObjectURL(url);
		} catch (err) {
			exportError = err instanceof LQAIApiError ? err.message : 'Export failed.';
		} finally {
			exportingFormat = null;
		}
	}

	// DE-304 / ADR 0040 — bulk operations.
	let bulkOpKind: TabularBulkOpKind = 'redline_rows';
	let bulkOpColumn = '';
	let bulkOpSkill = '';
	let bulkSkills: SkillSummary[] = [];
	let bulkInputDefs: SkillInputDef[] = [];
	let bulkSkillInputs: Record<string, unknown> = {};
	let bulkInputsLoading = false;
	$: eligibleBulkSkills = bulkSkills.filter((skill) =>
		bulkOpKind === 'redline_rows'
			? skill.output_format === 'report'
			: ['report', 'markdown', 'summary'].includes(skill.output_format ?? '')
	);
	let bulkInputRequest = 0;
	let bulkPreviewRequest = 0;
	async function loadBulkOpInputs(): Promise<void> {
		resetBulkOpPreview();
		bulkInputDefs = [];
		bulkSkillInputs = {};
		const request = ++bulkInputRequest;
		if (!bulkOpSkill) {
			bulkInputsLoading = false;
			return;
		}
		bulkInputsLoading = true;
		try {
			const definitions = await getInputs(bulkOpSkill);
			if (request !== bulkInputRequest) return;
			bulkInputDefs = flattenSkillInputs(definitions).filter(
				(def) => !['file', 'document'].includes(def.type ?? '')
			);
		} catch (err) {
			if (request === bulkInputRequest)
				bulkOpError = err instanceof Error ? err.message : 'Cannot load skill inputs.';
		} finally {
			if (request === bulkInputRequest) bulkInputsLoading = false;
		}
	}
	function changeBulkOpKind(): void {
		bulkOpSkill = '';
		loadBulkOpInputs();
	}
	function updateBulkSkillInputs(values: Record<string, unknown>): void {
		bulkSkillInputs = values;
		resetBulkOpPreview();
	}
	let bulkOpPreview: TabularBulkOpPreviewResponse | null = null;
	let bulkOpPreviewing = false;
	let bulkOpStarting = false;
	let bulkOpConfirmed = false;
	let bulkOpError: string | null = null;

	$: columnNames = execution?.columns.map((c) => c.name) ?? [];
	$: if (!bulkOpColumn && columnNames.length > 0) bulkOpColumn = columnNames[0];
	$: bulkOpNeedsConfirm = bulkOpPreview
		? requiresCostConfirmation(bulkOpPreview.estimated_cost_usd)
		: false;
	$: bulkOpRunnable =
		bulkOpPreview !== null &&
		!!bulkOpSkill &&
		!bulkOpStarting &&
		(!bulkOpNeedsConfirm || bulkOpConfirmed);

	function resetBulkOpPreview(): void {
		bulkPreviewRequest++;
		bulkOpPreview = null;
		bulkOpConfirmed = false;
		bulkOpError = null;
	}

	async function previewBulkOp(): Promise<void> {
		if (!executionId || bulkOpPreviewing) return;
		bulkOpPreviewing = true;
		const request = ++bulkPreviewRequest;
		bulkOpError = null;
		try {
			const preview = await previewTabularBulkOpCost(executionId, {
				kind: bulkOpKind,
				column_name: bulkOpColumn,
				skill_name: bulkOpSkill,
				skill_inputs: bulkSkillInputs
			});
			if (request === bulkPreviewRequest) {
				bulkOpPreview = preview;
				bulkOpConfirmed = false;
			}
		} catch (err) {
			if (request === bulkPreviewRequest) {
				bulkOpError = err instanceof LQAIApiError ? err.message : 'Cost preview failed.';
			}
		} finally {
			bulkOpPreviewing = false;
		}
	}

	async function startBulkOp(): Promise<void> {
		if (!executionId || !bulkOpRunnable || !bulkOpPreview) return;
		bulkOpStarting = true;
		bulkOpError = null;
		try {
			await createTabularBulkOp(executionId, {
				kind: bulkOpKind,
				column_name: bulkOpColumn,
				skill_name: bulkOpSkill,
				skill_inputs: bulkSkillInputs,
				skill_content_hash: bulkOpPreview.skill_content_hash,
				confirmed_cost_usd: bulkOpPreview.estimated_cost_usd
			});
			resetBulkOpPreview();
			// Re-fetch immediately so the new pending op appears and the
			// poll loop re-arms off its non-terminal status.
			await loadOnce();
		} catch (err) {
			bulkOpError = err instanceof LQAIApiError ? err.message : 'Failed to start bulk operation.';
		} finally {
			bulkOpStarting = false;
		}
	}

	onMount(() => {
		loadOnce();
		listSkills()
			.then((skills) => {
				bulkSkills = skills;
			})
			.catch((err) => {
				bulkOpError = err instanceof Error ? err.message : 'Cannot load skills.';
			});
	});
	onDestroy(() => {
		if (pollTimer) clearTimeout(pollTimer);
	});

	// The page title in the shell header (interface-redesign S2-2).
	usePageShell({ title: 'Tabular result', breadcrumb: [{ label: 'Tabular', href: '/lq-ai/tabular' }] });
</script>

<svelte:head>
	<title>Tabular result · LQ.AI</title>
</svelte:head>

<section class="lq-tabres">
	{#if loading && !execution}
		<div class="lq-tabres__state" data-testid="lq-tabres-loading">Loading…</div>
	{:else if loadError && !execution}
		<div class="lq-tabres__error" role="alert" data-testid="lq-tabres-error">{loadError}</div>
	{:else if execution}
		<header class="lq-tabres__header">
			<div>
				<p class="lq-tabres__sub">
					<strong>{skillNameDisplay(execution.skill_name)}</strong>
					· {docCount} docs × {colCount} cols
				</p>
			</div>
			<div class="lq-tabres__actions">
				{#if execution.status === 'completed'}
					<button
						type="button"
						class="lq-tabres__export"
						data-testid="lq-tabres-export-xlsx"
						on:click={() => handleExport('xlsx')}
						disabled={exportingFormat !== null}
						title="Download the grid as an .xlsx workbook with citations carried in cell comments."
					>
						{exportingFormat === 'xlsx' ? 'Exporting…' : 'Export XLSX'}
					</button>
					<button
						type="button"
						class="lq-tabres__export"
						data-testid="lq-tabres-export-csv"
						on:click={() => handleExport('csv')}
						disabled={exportingFormat !== null}
						title="Download the grid as a .csv with citations in a trailing citation_links column."
					>
						{exportingFormat === 'csv' ? 'Exporting…' : 'Export CSV'}
					</button>
				{/if}
				<button
					type="button"
					class="lq-tabres__rerun"
					data-testid="lq-tabres-rerun"
					on:click={() => goto('/lq-ai/tabular/new')}>Re-run as new execution</button
				>
			</div>
		</header>
		{#if exportError}
			<div class="lq-tabres__error" role="alert" data-testid="lq-tabres-export-error">
				{exportError}
			</div>
		{/if}

		<!-- Status banner -->
		<div class="lq-tabres__banner" data-status={execution.status} data-testid="lq-tabres-banner">
			<div class="lq-tabres__banner-row">
				<span class="lq-tabres__banner-label">Status:</span>
				<span class="lq-tabres__banner-status" data-testid="lq-tabres-status">
					{formatTabularStatus(execution.status)}
				</span>
				{#if !isTerminalStatus(execution.status)}
					<button
						type="button"
						class="lq-tabres__cancel"
						data-testid="lq-tabres-cancel"
						on:click={cancelRun}
						disabled={cancelling}
					>
						{cancelling ? 'Cancelling…' : 'Cancel'}
					</button>
				{/if}
				{#if execution.status === 'completed'}
					<span class="lq-tabres__banner-cost" data-testid="lq-tabres-cost">
						{formatReportedExtractionCost(
							execution.results,
							execution.cost_actual_usd,
							docCount * colCount
						)}
						{#if execution.cost_estimate_usd}
							(est. {formatCostUsd(execution.cost_estimate_usd)})
						{/if}
					</span>
				{/if}
			</div>
			{#if !isTerminalStatus(execution.status)}
				<div
					class="lq-tabres__progress"
					data-testid="lq-tabres-progress"
					role="progressbar"
					aria-valuemin="0"
					aria-valuemax="100"
					aria-valuenow={Math.round(fraction * 100)}
				>
					<div class="lq-tabres__progress-bar" style="width: {fraction * 100}%"></div>
					<span class="lq-tabres__progress-text">{formatProgress(fraction)}</span>
				</div>
			{/if}
			<TabularEnsembleHaltNotice results={execution.results} />
			{#if execution.error_text}
				<pre
					class="lq-tabres__banner-error"
					data-testid="lq-tabres-error-text">{execution.error_text}</pre>
			{/if}
		</div>

		{#if execution.columns.length > 0 && execution.document_ids.length > 0}
			<TabularGrid
				results={execution.results}
				columns={execution.columns}
				documentIds={execution.document_ids}
				{documentNameById}
				on:open={handleCellOpen}
			/>
		{:else}
			<div class="lq-tabres__state">No grid to render (empty execution).</div>
		{/if}

		<!-- Bulk operations (DE-304 / ADR 0040) — completed grids only. -->
		{#if execution.status === 'completed'}
			<section class="lq-bulkops" data-testid="lq-bulkops">
				<h2>Bulk operations</h2>
				<p class="lq-bulkops__hint">
					Run a follow-on operation over this grid. Outputs are drafts for attorney review, not
					final work product.
				</p>
				<div class="lq-bulkops__form">
					<fieldset class="lq-bulkops__kinds">
						<legend>Operation</legend>
						<label class="lq-bulkops__radio">
							<input
								type="radio"
								name="bulk-op-kind"
								value="redline_rows"
								bind:group={bulkOpKind}
								on:change={changeBulkOpKind}
								data-testid="lq-bulkops-kind-redline"
							/>
							Draft revisions for a column
						</label>
						<label class="lq-bulkops__radio">
							<input
								type="radio"
								name="bulk-op-kind"
								value="summarize_column"
								bind:group={bulkOpKind}
								on:change={changeBulkOpKind}
								data-testid="lq-bulkops-kind-summarize"
							/>
							Summarize a column
						</label>
					</fieldset>
					{#if columnNames.length > 0}
						<label class="lq-bulkops__field">
							<span>Column</span>
							<select
								bind:value={bulkOpColumn}
								on:change={resetBulkOpPreview}
								data-testid="lq-bulkops-column"
								aria-label="Column to process"
							>
								{#each columnNames as name}
									<option value={name}>{name}</option>
								{/each}
							</select>
						</label>
					{/if}
					<label class="lq-bulkops__field">
						<span>Drafting skill</span>
						<select
							bind:value={bulkOpSkill}
							on:change={loadBulkOpInputs}
							aria-label="Drafting skill"
							data-testid="lq-bulkops-skill"
						>
							<option value="">Choose a drafting skill</option>
							{#each eligibleBulkSkills as skill (skill.name)}
								<option value={skill.name}>{skill.title} · {skill.version}</option>
							{/each}
						</select>
					</label>
					<button
						type="button"
						class="lq-bulkops__btn"
						data-testid="lq-bulkops-preview"
						on:click={previewBulkOp}
						disabled={bulkOpPreviewing || !bulkOpSkill || bulkInputsLoading}
					>
						{bulkOpPreviewing ? 'Estimating…' : 'Preview cost'}
					</button>
				</div>
				{#if bulkOpSkill && bulkInputDefs.length > 0}
					<SkillInputForm
						skillName={bulkOpSkill}
						inputs={bulkInputDefs}
						values={bulkSkillInputs}
						onChange={updateBulkSkillInputs}
					/>
				{/if}
				{#if bulkOpPreview}
					<div class="lq-bulkops__preview" data-testid="lq-bulkops-preview-result">
						<span>
							{bulkOpPreview.skill_name} · {bulkOpPreview.skill_version} · {bulkOpPreview.calls_count}
							call(s) · est.
							{formatCostUsd(bulkOpPreview.estimated_cost_usd)}
						</span>
						{#if bulkOpNeedsConfirm}
							<label class="lq-bulkops__confirm">
								<input
									type="checkbox"
									bind:checked={bulkOpConfirmed}
									data-testid="lq-bulkops-confirm"
								/>
								I confirm this estimated cost.
							</label>
						{/if}
						<button
							type="button"
							class="lq-bulkops__btn lq-bulkops__btn--run"
							data-testid="lq-bulkops-run"
							on:click={startBulkOp}
							disabled={!bulkOpRunnable}
						>
							{bulkOpStarting ? 'Starting…' : `Run ${bulkOpKindLabel(bulkOpKind)}`}
						</button>
					</div>
				{/if}
				{#if bulkOpError}
					<div class="lq-tabres__error" role="alert" data-testid="lq-bulkops-error">
						{bulkOpError}
					</div>
				{/if}

				{#if (execution.bulk_ops ?? []).length > 0}
					<ul class="lq-bulkops__list" data-testid="lq-bulkops-list">
						{#each execution.bulk_ops ?? [] as op (op.id)}
							<li class="lq-bulkops__op" data-status={op.status}>
								<div class="lq-bulkops__op-head">
									<a href={`/lq-ai/tabular/bulk-ops/${op.id}`}
										>{bulkOpKindLabel(op.kind)} · {op.params.column_name}</a
									>
									<span
										class="lq-bulkops__op-status"
										data-failed={op.status === 'failed' ||
											(op.results?.summary.failed_items ?? 0) > 0}
										data-testid="lq-bulkops-op-status"
									>
										{bulkOpStatusSummary(op)}
									</span>
								</div>
								{#if op.status === 'failed' && op.error_text}
									<pre class="lq-tabres__banner-error">{op.error_text}</pre>
								{/if}
								{#if op.results}
									{#each op.results.items as item, i (i)}
										<details class="lq-bulkops__item" data-status={item.status}>
											<summary>
												{bulkOpItemHeading(op, item)}
												{#if item.status === 'failed'}
													<span class="lq-bulkops__item-failed" data-testid="lq-bulkops-item-failed"
														>failed</span
													>
												{/if}
											</summary>
											<BulkDraftContent {item} />
										</details>
									{/each}
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		{/if}
	{/if}

	{#if openCell}
		<TabularCitationModal
			documentName={openCell.documentName}
			columnName={openCell.columnName}
			cell={openCell.cell}
			on:close={closeCellModal}
		/>
	{/if}
</section>

<style>
	.lq-tabres {
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
		max-width: 80rem;
		margin: 0 auto;
		padding: 1.5rem;
	}
	.lq-tabres__header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 1rem;
	}
	.lq-tabres__sub {
		margin: 0.25rem 0 0;
		color: var(--lq-text-secondary);
		font-size: 0.875rem;
	}
	.lq-tabres__actions {
		display: flex;
		gap: 0.5rem;
		align-items: center;
		flex-wrap: wrap;
	}
	.lq-tabres__rerun,
	.lq-tabres__export {
		padding: 0.5rem 0.75rem;
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		background: var(--lq-surface);
		font-size: 0.875rem;
		cursor: pointer;
	}
	.lq-tabres__export:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.lq-tabres__banner {
		padding: 0.875rem 1rem;
		background: var(--lq-inset);
		border-radius: var(--lq-radius-input);
		border: 1px solid var(--lq-border);
	}
	.lq-tabres__banner[data-status='completed'] {
		background: var(--lq-success-soft);
		border-color: var(--lq-success-border);
	}
	.lq-tabres__banner[data-status='failed'] {
		background: var(--lq-error-soft);
		border-color: var(--lq-error-border);
	}
	.lq-tabres__banner[data-status='cancelled'] {
		background: var(--lq-inset);
		border-color: var(--lq-border);
	}
	.lq-tabres__banner-row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.lq-tabres__banner-label {
		font-size: 0.75rem;
		color: var(--lq-text-secondary);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.lq-tabres__banner-status {
		font-weight: 600;
	}
	.lq-tabres__banner-cost {
		margin-left: auto;
		font-size: 0.8125rem;
		color: var(--lq-text-secondary);
	}
	.lq-tabres__cancel {
		padding: 0.25rem 0.625rem;
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		background: var(--lq-surface);
		font-size: 0.75rem;
		cursor: pointer;
	}
	.lq-tabres__cancel:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.lq-tabres__progress {
		position: relative;
		height: 1.25rem;
		margin-top: 0.5rem;
		background: var(--lq-surface);
		border-radius: var(--lq-radius-pill);
		border: 1px solid var(--lq-border);
		overflow: hidden;
	}
	.lq-tabres__progress-bar {
		height: 100%;
		background: var(--lq-accent);
		transition: width 0.3s ease-out;
	}
	.lq-tabres__progress-text {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--lq-text);
		mix-blend-mode: difference;
	}
	.lq-tabres__banner-error {
		margin: 0.625rem 0 0;
		padding: 0.5rem 0.75rem;
		background: var(--lq-surface);
		border-radius: var(--lq-radius-tile);
		font-size: 0.8125rem;
		white-space: pre-wrap;
		max-height: 6rem;
		overflow: auto;
	}
	.lq-tabres__state {
		padding: 1.5rem;
		text-align: center;
		color: var(--lq-text-secondary);
		background: var(--lq-inset);
		border-radius: var(--lq-radius-card);
	}
	.lq-tabres__error {
		padding: 0.875rem;
		background: var(--lq-error-soft);
		border: 1px solid var(--lq-error-border);
		border-radius: var(--lq-radius-input);
		color: var(--lq-error);
	}

	/* Bulk operations (DE-304) */
	.lq-bulkops {
		padding: 1rem;
		background: var(--lq-inset);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.lq-bulkops h2 {
		margin: 0;
		font-size: 1rem;
		font-weight: 600;
	}
	.lq-bulkops__hint {
		margin: 0;
		font-size: 0.875rem;
		color: var(--lq-text-secondary);
	}
	.lq-bulkops__form {
		display: grid;
		grid-template-columns: minmax(10rem, 1fr) minmax(14rem, 2fr) auto;
		align-items: end;
		gap: 1rem;
		font-size: 0.875rem;
		line-height: 1.5;
	}
	.lq-bulkops__kinds {
		grid-column: 1 / -1;
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem 1.25rem;
		border: 0;
		margin: 0;
		padding: 0;
	}
	.lq-bulkops__kinds legend,
	.lq-bulkops__field > span {
		font-size: 0.8125rem;
		color: var(--lq-text-secondary);
	}
	.lq-bulkops__kinds legend {
		margin-bottom: 0.5rem;
	}
	.lq-bulkops__field {
		display: flex;
		flex-direction: column;
		gap: 0.375rem;
		min-width: 0;
	}
	.lq-bulkops__field select {
		width: 100%;
		min-height: 2.5rem;
		padding: 0.5rem 2rem 0.5rem 0.75rem;
		border: 1px solid var(--lq-border-strong);
		border-radius: var(--lq-radius-input);
		background-color: var(--lq-canvas);
		color: var(--lq-text);
		font: inherit;
	}
	.lq-bulkops__field select:focus-visible,
	.lq-bulkops__btn:focus-visible,
	.lq-bulkops__radio input:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-bulkops__radio {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		font-size: 0.875rem;
	}
	.lq-bulkops__btn {
		min-height: 2.5rem;
		padding: 0.5rem 0.75rem;
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		background: var(--lq-canvas);
		color: var(--lq-text);
		font: inherit;
		font-size: 0.875rem;
		cursor: pointer;
	}
	.lq-bulkops__btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.lq-bulkops__btn--run {
		font-weight: 600;
	}
	.lq-bulkops__preview {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
		font-size: 0.875rem;
	}
	.lq-bulkops__confirm {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		font-size: 0.8125rem;
	}
	.lq-bulkops__list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.lq-bulkops__op {
		padding: 0.75rem;
		background: var(--lq-surface);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-input);
	}
	.lq-bulkops__op-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}
	.lq-bulkops__op-status {
		font-size: 0.8125rem;
		color: var(--lq-text-secondary);
	}
	.lq-bulkops__op-status[data-failed='true'] {
		color: var(--lq-error);
		font-weight: 600;
	}
	.lq-bulkops__item {
		margin-top: 0.5rem;
		border-top: 1px solid var(--lq-border);
		padding-top: 0.5rem;
		font-size: 0.875rem;
	}
	.lq-bulkops__item summary {
		cursor: pointer;
	}
	.lq-bulkops__item-failed {
		margin-left: 0.5rem;
		color: var(--lq-error);
		font-weight: 600;
		font-size: 0.75rem;
		text-transform: uppercase;
	}
	@media (max-width: 640px) {
		.lq-bulkops__form {
			grid-template-columns: minmax(0, 1fr);
		}
		.lq-bulkops__kinds {
			flex-direction: column;
		}
	}
</style>

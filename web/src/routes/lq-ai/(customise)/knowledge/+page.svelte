<script lang="ts">
	/**
	 * /lq-ai/knowledge — the Knowledge list under Customise (board #13; C49;
	 * interface-redesign P2.5). A search row with "New knowledge base" at its
	 * end, a filter row, then one table of the caller's active knowledge
	 * bases; each name links to the base's page.
	 *
	 * The page makes the calls it made before: `GET /knowledge-bases` (active
	 * bases only) and, from the inline form, `POST /knowledge-bases`. Search
	 * and the filters work on the loaded list on the client. "Used in" and
	 * "Last used" (columns and filters) appear only when the response carries
	 * `used_in` / `last_used_at` (the A2 api change); without them they are
	 * left out rather than shown empty.
	 */
	import { onMount, tick } from 'svelte';
	import { IconPlus } from '@tabler/icons-svelte';

	import { listKnowledgeBases, createKnowledgeBase } from '$lib/lq-ai/api/knowledgeBases';
	import { LQAIApiError } from '$lib/lq-ai/api/client';
	import type { KnowledgeBase } from '$lib/lq-ai/types';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import LqSearchRow from '$lib/lq-ai/components/shared/LqSearchRow.svelte';
	import LqFilterRow from '$lib/lq-ai/components/shared/LqFilterRow.svelte';
	import LqFilterSelect from '$lib/lq-ai/components/shared/LqFilterSelect.svelte';
	import LqListCount from '$lib/lq-ai/components/shared/LqListCount.svelte';
	import KnowledgeBaseTable from '$lib/lq-ai/components/KnowledgeBaseTable.svelte';
	import {
		LAST_USED_ANY,
		LAST_USED_OPTIONS,
		USED_IN_ANY,
		filterKnowledgeBases,
		nextKnowledgeRefresh,
		hasLastUsed,
		hasUsedIn,
		usedInOptions
	} from '$lib/lq-ai/knowledge/knowledgeList';

	let kbs: KnowledgeBase[] = [];
	/** True until the first load settles. */
	let firstLoad = true;
	let listError: string | null = null;

	let creating = false;
	let createError: string | null = null;
	let showCreateForm = false;
	let newName = '';
	let newDescription = '';
	let nameInput: HTMLInputElement | null = null;

	let query = '';
	let usedInFilter = USED_IN_ANY;
	let lastUsedFilter = LAST_USED_ANY;
	let mounted = false;
	let clockTimer: ReturnType<typeof setTimeout>;
	let now = new Date();

	async function load(): Promise<void> {
		listError = null;
		try {
			kbs = await listKnowledgeBases();
			refreshClock();
		} catch (e) {
			console.error('lq-ai/knowledge: load failed', e);
			listError =
				e instanceof LQAIApiError
					? e.message
					: e instanceof Error
						? e.message
						: 'Failed to load knowledge bases.';
		} finally {
			firstLoad = false;
		}
	}

	$: showUsedIn = hasUsedIn(kbs);
	$: showLastUsed = hasLastUsed(kbs);
	$: visibleKbs = filterKnowledgeBases(
		kbs,
		{
			query,
			usedIn: showUsedIn ? usedInFilter : USED_IN_ANY,
			lastUsed: showLastUsed ? lastUsedFilter : LAST_USED_ANY
		},
		now
	);
	$: filtered = visibleKbs.length !== kbs.length;
	$: matterOptions = usedInOptions(kbs);

	async function openCreate(): Promise<void> {
		createError = null;
		newName = '';
		newDescription = '';
		showCreateForm = true;
		// Focus the name field, so the form opened from the search row is
		// where the keyboard is.
		await tick();
		nameInput?.focus();
	}

	/** Close the form; focus goes back to "New knowledge base", which opened it. */
	async function closeCreate(): Promise<void> {
		showCreateForm = false;
		await tick();
		document.querySelector<HTMLElement>('[data-testid="lq-ai-knowledge-new-btn"]')?.focus();
	}

	async function handleCreate(): Promise<void> {
		const name = newName.trim();
		if (!name) {
			createError = 'Name is required.';
			return;
		}
		creating = true;
		createError = null;
		try {
			const created = await createKnowledgeBase({
				name,
				description: newDescription.trim() || null
			});
			kbs = [created, ...kbs];
			void closeCreate();
		} catch (e) {
			console.error('lq-ai/knowledge: create failed', e);
			createError =
				e instanceof LQAIApiError
					? e.message
					: e instanceof Error
						? e.message
						: 'Failed to create knowledge base.';
		} finally {
			creating = false;
		}
	}

	/** Clear the search and filters; the button goes, so focus moves to the search box. */
	async function clearFilters(): Promise<void> {
		query = '';
		usedInFilter = USED_IN_ANY;
		lastUsedFilter = LAST_USED_ANY;
		refreshClock();
		await tick();
		document.querySelector<HTMLElement>('[data-testid="lq-ai-knowledge-search"]')?.focus();
	}

	function refreshClock(): void {
		now = new Date();
	}

	$: if (mounted) {
		clearTimeout(clockTimer);
		clockTimer = setTimeout(refreshClock, nextKnowledgeRefresh(kbs, lastUsedFilter, now));
	}

	onMount(() => {
		mounted = true;
		refreshClock();
		void load();
		document.addEventListener('visibilitychange', refreshClock);
		return () => {
			clearTimeout(clockTimer);
			document.removeEventListener('visibilitychange', refreshClock);
		};
	});

	// The header title is the Customise layout's (P2.4a): the list pages show
	// "Customise" over the tab row, as the boards draw them.
</script>

<svelte:head>
	<title>Knowledge · LQ.AI</title>
</svelte:head>

<!-- Width and outer padding come from the Customise column (CustomisePage, P2.4a). -->
<div class="lq-knowledge" data-testid="lq-ai-knowledge-page">
	<LqSearchRow
		label="Search knowledge bases"
		bind:value={query}
		class="lq-knowledge-search"
		data-testid="lq-ai-knowledge-search"
	>
		<button
			slot="action"
			type="button"
			class="lq-knowledge-btn lq-knowledge-btn-filled"
			on:click={openCreate}
			aria-expanded={showCreateForm}
			aria-controls="lq-knowledge-create"
			data-testid="lq-ai-knowledge-new-btn"
			><IconPlus size={14} stroke={2.2} aria-hidden="true" />New knowledge base</button
		>
	</LqSearchRow>

	{#if showCreateForm}
		<section
			id="lq-knowledge-create"
			class="lq-knowledge-create"
			aria-label="New knowledge base"
			data-testid="lq-ai-knowledge-create-form"
		>
			<label class="lq-knowledge-field">
				<LqText as="span" size="12" weight="semibold" tone="tertiary">Name</LqText>
				<input
					type="text"
					bind:this={nameInput}
					bind:value={newName}
					placeholder="e.g. NDA precedent"
					maxlength="200"
					data-testid="lq-ai-knowledge-create-name"
				/>
			</label>
			<label class="lq-knowledge-field">
				<LqText as="span" size="12" weight="semibold" tone="tertiary">Description (optional)</LqText>
				<textarea
					bind:value={newDescription}
					placeholder="What's in this knowledge base? Where should it be used?"
					rows="2"
					maxlength="2000"
					data-testid="lq-ai-knowledge-create-description"
				></textarea>
			</label>
			{#if createError}
				<p class="lq-knowledge-alert" role="alert">{createError}</p>
			{/if}
			<div class="lq-knowledge-create-actions">
				<button
					type="button"
					class="lq-knowledge-btn lq-knowledge-btn-outline"
					on:click={closeCreate}
					disabled={creating}>Cancel</button
				>
				<button
					type="button"
					class="lq-knowledge-btn lq-knowledge-btn-filled"
					on:click={handleCreate}
					disabled={creating || !newName.trim()}
					data-testid="lq-ai-knowledge-create-submit"
				>
					{creating ? 'Creating…' : 'Create knowledge base'}
				</button>
			</div>
		</section>
	{/if}

	{#if !firstLoad && !listError && kbs.length > 0 && (showUsedIn || showLastUsed)}
		<!-- Only the filters the response can answer: both need the A2 fields.
		     None after a failed load: their options would come from a partial list. -->
		<LqFilterRow label="Filter knowledge bases" class="lq-knowledge-filters">
			{#if showUsedIn}
				<LqFilterSelect
					label="Used in"
					options={matterOptions}
					bind:value={usedInFilter}
					onValueChange={refreshClock}
					data-testid="lq-ai-knowledge-filter-used-in"
				/>
			{/if}
			{#if showLastUsed}
				<LqFilterSelect
					label="Last used"
					options={LAST_USED_OPTIONS}
					bind:value={lastUsedFilter}
					onValueChange={refreshClock}
					data-testid="lq-ai-knowledge-filter-last-used"
				/>
			{/if}
		</LqFilterRow>
	{/if}

	{#if listError}
		<p class="lq-knowledge-alert" role="alert">Couldn't load knowledge bases: {listError}</p>
	{/if}

	{#if firstLoad}
		<LqText as="p" size="14" tone="secondary">Loading…</LqText>
	{:else if !listError || kbs.length > 0}
		<!-- A failed load says so and shows no empty line or count: nothing is known. -->
		{#if kbs.length === 0}
			<LqText as="p" size="14" tone="secondary" data-testid="lq-ai-knowledge-empty">
				No knowledge bases yet.
				{#if !showCreateForm}
					<button type="button" class="lq-knowledge-inline" on:click={openCreate}
						>Create one</button
					> to start collecting documents.
				{/if}
			</LqText>
		{:else if visibleKbs.length === 0}
			<LqText as="p" size="14" tone="secondary" data-testid="lq-ai-knowledge-empty-filtered">
				No knowledge bases match.
				<button type="button" class="lq-knowledge-inline" on:click={clearFilters}
					>Clear filters</button
				>
			</LqText>
		{:else}
			<KnowledgeBaseTable kbs={visibleKbs} {showUsedIn} {showLastUsed} {now} />
		{/if}
		<!-- No count while the load error stands: a base created since is not the whole list. -->
		{#if kbs.length > 0 && !listError}
			<LqListCount
				count={visibleKbs.length}
				noun="knowledge base"
				total={filtered ? kbs.length : undefined}
			/>
		{/if}
	{/if}
</div>

<style>
	.lq-knowledge {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-4);
		min-width: 0;
	}
	/* The board's 38 px pill with a 6 px icon gap and 14 px sides, as the
	   Skills tab's buttons; none of the three is on the spacing scale. */
	.lq-knowledge-btn {
		height: 38px;
		box-sizing: border-box;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 0 14px;
		border-radius: var(--lq-radius-pill);
		font: inherit;
		font-size: 13px;
		font-weight: 600;
		white-space: nowrap;
		cursor: pointer;
	}
	.lq-knowledge-btn-filled {
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		border: 1px solid var(--lq-accent);
	}
	.lq-knowledge-btn-filled:hover:not(:disabled) {
		opacity: 0.9;
	}
	.lq-knowledge-btn-outline {
		background: transparent;
		color: var(--lq-text);
		border: 1px solid var(--lq-border);
		font-weight: 500;
	}
	.lq-knowledge-btn-outline:hover:not(:disabled) {
		background: var(--lq-inset);
	}
	.lq-knowledge-btn:disabled {
		opacity: 0.55;
		cursor: not-allowed;
	}
	.lq-knowledge-btn:focus-visible,
	.lq-knowledge-inline:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	/* The filter row sits close under the search row, as on the board. */
	.lq-knowledge :global(.lq-knowledge-filters) {
		margin-top: -6px;
	}
	.lq-knowledge-create {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-3);
		padding: var(--lq-space-4);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		background: var(--lq-inset);
	}
	.lq-knowledge-field {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-1);
	}
	.lq-knowledge-field input,
	.lq-knowledge-field textarea {
		background: var(--lq-canvas);
		border: 1px solid var(--lq-border-strong);
		border-radius: var(--lq-radius-input);
		padding: var(--lq-space-2) var(--lq-space-3);
		font-size: 14px;
		color: var(--lq-text);
		font-family: inherit;
		resize: vertical;
	}
	.lq-knowledge-field input:focus,
	.lq-knowledge-field textarea:focus {
		outline: none;
		border-color: var(--lq-accent);
		box-shadow: 0 0 0 2px var(--lq-accent-soft);
	}
	.lq-knowledge-create-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--lq-space-2);
		justify-content: flex-end;
	}
	.lq-knowledge-alert {
		margin: 0;
		padding: var(--lq-space-3);
		border: 1px solid var(--lq-error-border);
		border-radius: var(--lq-radius-input);
		background: var(--lq-error-bg);
		color: var(--lq-error-text);
		font-size: 14px;
	}
	.lq-knowledge-inline {
		all: unset;
		cursor: pointer;
		text-decoration: underline;
		color: var(--lq-text);
		border-radius: var(--lq-radius-input);
	}
	/* Phone width: the button wraps under the search box instead of squashing it. */
	@media (max-width: 640px) {
		.lq-knowledge :global(.lq-knowledge-search) {
			flex-wrap: wrap;
		}
		.lq-knowledge :global(.lq-knowledge-search .lq-search-field) {
			flex: 1 1 100%;
		}
	}
</style>

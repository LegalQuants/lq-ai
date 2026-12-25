<script lang="ts">
	/**
	 * All chats (board #04; C24, C42; interface-redesign P2.3): the list page at `/lq-ai/chats`
	 * when no chat is open. It replaces the chat screen's own list column, which offered "All
	 * chats", a row per matter, "Without a project" and "Show archived".
	 *
	 * Chat (the title, the row's link to the chat), Matter (its name, the privileged lock, or "No
	 * matter") and Updated. Status asks the api for active or archived chats; Matter asks for one
	 * matter's chats when one is chosen (every author's, as the matter page lists them); Search,
	 * "No matter" and Updated filter what is loaded. The list arrives in pages and is never
	 * presented as complete while older chats are left to load (see `chat/chatsList.ts`).
	 * "New chat" in the page header starts a chat outside any matter, as the sidebar's does.
	 *
	 * On a phone (640 px and below) the Matter column gives way to a second line under each
	 * chat's title, drawn from the same value, so two chats with the same title can be told apart
	 * without scrolling sideways (Joel's review of #870). The table then fits its frame.
	 */
	import { onDestroy, onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { chatsApi, projectsApi } from '../api';
	import { createListedChat } from '../chat/selection';
	import { chatHref } from '../run/links';
	import {
		CHATS_PAGE_SIZE,
		CHAT_STATUS_OPTIONS,
		MATTER_ALL,
		chatCountNoun,
		chatMatter,
		chatStatusFrom,
		chatTitle,
		createChatListLoader,
		filterChats,
		matterIndex,
		matterOptions,
		matterToRequest,
		newChatMatterFor,
		partialListNote,
		type ChatMatterInfo
	} from '../chat/chatsList';
	import { runningStarts, startChatOnce, singleFlight } from '../chat/startChat';
	import { UPDATED_ANY, UPDATED_OPTIONS, listDate } from '../lists/updated';
	import { tierFloorLabel } from '../matters/mattersList';
	import { usePageShell, type PageHeaderAction } from '../rightSidebar';
	import LqText from './shared/LqText.svelte';
	import LqTable from './shared/LqTable';
	import LqSearchRow from './shared/LqSearchRow.svelte';
	import LqFilterRow from './shared/LqFilterRow.svelte';
	import LqFilterSelect from './shared/LqFilterSelect.svelte';
	import LqListCount from './shared/LqListCount.svelte';
	import TrustPill from './TrustPill.svelte';

	/** A matter to list on arrival (`/lq-ai/chats?project_id=…`). */
	export let initialMatter: string | undefined = undefined;

	let matters = new Map<string, ChatMatterInfo>();
	let mattersLoaded = false;
	let mattersFailed = false;

	let query = '';
	let matter: string = initialMatter ?? MATTER_ALL;
	let updated = UPDATED_ANY;
	let status: string = 'active';

	// The list and its paging live in a store (chat/chatsList.ts), so its rules are unit-tested.
	const list = createChatListLoader((status, projectId, cursor) =>
		chatsApi.listChats({
			project_id: projectId ?? undefined,
			archived: status === 'archived',
			cursor,
			limit: CHATS_PAGE_SIZE
		})
	);
	$: ({
		items,
		nextCursor,
		status: loadedStatus,
		matter: loadedMatter,
		firstLoad,
		loading,
		loadingMore,
		error,
		moreFailed,
		loadedAt: now
	} = $list);

	/**
	 * Load the first pages for a status and matter. A failed load keeps the rows already shown and
	 * puts Status and Matter back to what they belong to, so the list never shows one set of chats
	 * under another's filters.
	 */
	async function load(nextStatus: ReturnType<typeof chatStatusFrom>, projectId: string | null): Promise<void> {
		const outcome = await list.load(nextStatus, projectId);
		if (outcome !== 'failed') return;
		const loaded = list.current();
		status = loaded.status;
		if (matterToRequest(matter) !== loaded.matter) matter = loaded.matter ?? MATTER_ALL;
	}

	async function loadMore(): Promise<void> {
		const added = await list.loadMore();
		if (!added) return;
		// Focus the first chat that arrived, if the filters show it; otherwise, with the button gone
		// once the list is complete, the search box rather than the page's top.
		await tick();
		const shown = added.find((c) => visible.some((v) => v.id === c.id));
		if (shown) rowLink(shown.id)?.focus();
		else if (list.current().nextCursor === null)
			document.querySelector<HTMLInputElement>('[data-testid="lq-ai-chats-search"]')?.focus();
	}

	function rowLink(id: string): HTMLElement | null {
		if (typeof document === 'undefined') return null;
		return document.querySelector<HTMLElement>(`[data-chat-link="${CSS.escape(id)}"]`);
	}

	function reloadIfNeeded(): void {
		const nextStatus = chatStatusFrom(status);
		const projectId = matterToRequest(matter);
		if (loading || nextStatus !== loadedStatus || projectId !== loadedMatter || error)
			void load(nextStatus, projectId);
	}

	/** Retry what failed: the first pages for the filters shown, or the older pages. */
	function retry(): void {
		if (moreFailed) void loadMore();
		else void load(chatStatusFrom(status), matterToRequest(matter));
	}

	async function loadMatters(): Promise<void> {
		try {
			const [active, archived] = await Promise.all([
				projectsApi.listProjects({ includeSandbox: true }),
				projectsApi.listProjects({ archived: true })
			]);
			matters = matterIndex(active, archived);
			mattersFailed = false;
		} catch (e) {
			console.error('lq-ai: matters for All chats failed to load', e);
			mattersFailed = true;
		} finally {
			mattersLoaded = true;
		}
	}

	onMount(() => {
		void loadMatters();
		void load('active', matterToRequest(matter));
	});

	// Matter options: a matter asked for by address but not among those loaded keeps an option of
	// its own, so the filter does not drop it (S2-3 writes back the first option otherwise).
	$: options = (() => {
		const list = matterOptions(matters);
		const asked = matterToRequest(matter);
		if (asked && !matters.has(asked))
			list.push({ value: asked, label: 'Matter not available' });
		return list;
	})();

	$: filters = { query, matter, updated };
	$: visible = filterChats(items, filters);
	$: complete = nextCursor === null;
	$: narrowed = visible.length !== items.length;
	$: partial = partialListNote(items.length, complete);

	async function clearFilters(): Promise<void> {
		query = '';
		updated = UPDATED_ANY;
		matter = MATTER_ALL;
		reloadIfNeeded();
		await tick();
		document.querySelector<HTMLInputElement>('[data-testid="lq-ai-chats-search"]')?.focus();
	}

	// Where "New chat" starts a chat (newChatMatterFor): the matter the list shows when it is one
	// of the caller's and not archived. An unresolved or archived selection blocks creation.
	$: newChatMatter = newChatMatterFor(loadedMatter, matters);
	// A matter asked for (by address or filter) that is not among the caller's matters.
	$: matterUnavailable = mattersLoaded && loadedMatter !== null && !matters.has(loadedMatter);

	let alive = true;
	onDestroy(() => { alive = false; });
	$: startKey = 'list:' + (newChatMatter ?? 'unscoped');
	$: creating = $runningStarts.has(startKey);
	// Only All and No matter may create an unscoped chat. Recheck at activation too.
	function canCreate(selected: string, target: string | null, busy: boolean): boolean {
		return !busy && matterToRequest(selected) === target;
	}
	$: unavailable = !canCreate(matter, newChatMatter, firstLoad || loading || creating || !!error || chatStatusFrom(status) !== loadedStatus);
	let createError: string | null = null;
	const newChat = singleFlight(async (): Promise<void> => {
		if (!alive || unavailable || matterToRequest(matter) !== newChatMatter) return;
		const selected = matter;
		const target = newChatMatter;
		createError = null;
		try {
			const result = await startChatOnce(startKey, {
				create: () => createListedChat(target),
				current: () => alive && selected === matter && target === newChatMatter,
				open: (chat) => goto(chatHref(chat.id))
			});
			if (result.kind === 'failed') throw result.error;
		} catch (e) {
			createError = `Couldn't start a chat: ${e instanceof Error ? e.message : 'unknown error'}`;
		}
	});

	/** "New chat" in the page header (C48), disabled while one is being made. */
	function headerActions(busy: boolean, inMatter: boolean): PageHeaderAction[] {
		return [
			{
				label: inMatter ? 'New chat in this matter' : 'New chat',
				variant: 'primary',
				onSelect: () => void newChat(),
				disabled: busy,
				testId: 'lq-ai-new-chat-btn'
			}
		];
	}
	const shell = usePageShell({ title: 'All chats', actions: headerActions(true, false) });
	$: shell.header({ title: 'All chats', actions: headerActions(unavailable, newChatMatter !== null) });

	function matterTitle(m: ChatMatterInfo): string {
		const tier = tierFloorLabel(m.tierFloor);
		return [m.name, m.privileged ? 'Privileged' : null, tier, m.archived ? 'Archived' : null]
			.filter(Boolean)
			.join(' · ');
	}

	$: emptyText = matterUnavailable
		? 'This matter is not available: it does not exist, or you do not have access to it.'
		: loadedMatter !== null
			? loadedStatus === 'archived'
				? 'No archived chats in this matter.'
				: 'No chats in this matter yet.'
			: loadedStatus === 'archived'
				? 'No archived chats.'
				: 'No chats yet. Start one with New chat.';
</script>

<main class="lq-chats" data-testid="lq-ai-all-chats">
	<LqSearchRow
		label="Search chats"
		placeholder="Search chats by title"
		bind:value={query}
		data-testid="lq-ai-chats-search"
	/>

	{#if mattersLoaded}
		<!-- Mounted once the matters are in: a Matter value asked for by address must be among the
		     options before the filter reads it (S2-3). -->
		<LqFilterRow label="Filter chats" class="lq-chats-filters">
			<LqFilterSelect
				label="Matter"
				{options}
				bind:value={matter}
				onValueChange={reloadIfNeeded}
				busy={loading || creating}
				data-testid="lq-ai-chats-filter-matter"
			/>
			<LqFilterSelect
				label="Updated"
				options={UPDATED_OPTIONS}
				bind:value={updated}
				data-testid="lq-ai-chats-filter-updated"
			/>
			<LqFilterSelect
				label="Status"
				options={CHAT_STATUS_OPTIONS}
				bind:value={status}
				onValueChange={reloadIfNeeded}
				busy={loading || creating}
				data-testid="lq-ai-chats-filter-status"
			/>
		</LqFilterRow>
	{/if}

	{#if error || createError}
		<div class="lq-chats-alert-row">
			<p class="lq-chats-alert" role="alert">{error ?? createError}</p>
			{#if error && !loadingMore}
				<button
					type="button"
					class="lq-chats-more-btn"
					disabled={loading}
					on:click={retry}
					data-testid="lq-ai-chats-retry">Retry</button
				>
			{/if}
		</div>
	{/if}
	{#if mattersFailed}
		<LqText as="p" size="13" tone="secondary" data-testid="lq-ai-chats-matters-failed">
			Matter names could not be loaded; chats in a matter say "Matter not available".
		</LqText>
	{/if}

	{#if firstLoad}
		<LqText as="p" size="14" tone="secondary" role="status">Loading chats…</LqText>
	{:else if !error || items.length > 0}
		{#if items.length === 0}
			<LqText as="p" size="14" tone="secondary" data-testid="lq-ai-chats-empty">
				{complete ? emptyText : 'No chats in the pages loaded so far.'}
			</LqText>
		{:else if visible.length === 0}
			<LqText as="p" size="14" tone="secondary" data-testid="lq-ai-chats-empty-filtered">
				{complete ? 'No chats match.' : 'No loaded chats match.'}
				<button type="button" class="lq-chats-clear" disabled={loading || creating} on:click={clearFilters}>Clear filters</button>
			</LqText>
		{:else}
			<!-- The matter, as the Matter column and as a phone's second line under the title. Only
			     one of the two is shown (and so read out) at a time; see the styles. -->
			{#snippet matterLabel(where: ReturnType<typeof chatMatter>)}
				{#if where.kind === 'known'}
					<span class="lq-chats-matter" title={matterTitle(where.matter)}>
						<span class="lq-chats-matter-line">
							<span class="lq-chats-matter-name">{where.matter.name}</span>
							{#if where.matter.archived}
								<span class="lq-chats-muted">(archived)</span>
							{/if}
						</span>
						{#if where.matter.privileged}
							<!-- The pill the old chat list drew beside a privileged matter, as on All
							     matters: the lock and the word, in the governance tone. -->
							<span class="lq-chats-marks">
								<TrustPill variant="secure" tone="slate" lock label="Privileged" />
							</span>
						{/if}
					</span>
				{:else if where.kind === 'none'}
					<span class="lq-chats-muted">No matter</span>
				{:else}
					<span class="lq-chats-muted">Matter not available</span>
				{/if}
			{/snippet}
			<LqTable
				caption={loadedStatus === 'archived' ? 'Archived chats' : 'Chats'}
				size="sm"
				minWidth="var(--all-chats-table-min)"
				class="lq-chats-table"
				data-testid="lq-ai-chats-table"
			>
				<LqTable.Head>
					<LqTable.Row>
						<LqTable.Th>Chat</LqTable.Th>
						<LqTable.Th width="240px" class="lq-chats-matter-col">Matter</LqTable.Th>
						<LqTable.Th
							width="var(--all-chats-updated-width)"
							align="end"
							class="lq-chats-updated-col">Updated</LqTable.Th
						>
					</LqTable.Row>
				</LqTable.Head>
				<LqTable.Body>
					{#each visible as chat (chat.id)}
						{@const where = chatMatter(chat, matters)}
						<LqTable.Row data-testid="lq-ai-chat-row" data-chat-id={chat.id}>
							<LqTable.Th scope="row" class="lq-chats-name-cell">
								<span class="lq-chats-name">
									<a
										class="lq-chats-link"
										href={chatHref(chat.id)}
										title={chatTitle(chat)}
										data-chat-link={chat.id}
										data-testid={`lq-ai-chat-${chat.id}`}>{chatTitle(chat)}</a
									>
									{#if chat.archived_at}
										<TrustPill variant="warn" label="Archived" />
									{/if}
								</span>
								<span class="lq-chats-phone-matter" data-testid="lq-ai-chat-phone-matter"
									>{@render matterLabel(where)}</span
								>
							</LqTable.Th>
							<LqTable.Td class="lq-chats-matter-cell lq-chats-matter-col">
								{@render matterLabel(where)}
							</LqTable.Td>
							<LqTable.Td align="end" class="lq-chats-updated-col">
								<time datetime={chat.updated_at} class="lq-chats-date"
									>{listDate(chat.updated_at, now)}</time
								>
							</LqTable.Td>
						</LqTable.Row>
					{/each}
				</LqTable.Body>
			</LqTable>
		{/if}
	{/if}

	{#if !firstLoad && items.length > 0}
		<!-- Stays mounted across reloads so the new count is announced. The total is given only
		     when every chat is loaded. -->
		<LqListCount
			count={visible.length}
			noun={chatCountNoun(loadedStatus, complete)}
			total={complete && narrowed ? items.length : undefined}
		/>
	{/if}
	{#if !firstLoad && partial}
		<div class="lq-chats-more">
			<LqText as="p" size="13" tone="secondary" data-testid="lq-ai-chats-partial">{partial}</LqText>
			<button
				type="button"
				class="lq-chats-more-btn"
				disabled={loadingMore || loading}
				on:click={loadMore}
				data-testid="lq-ai-chats-load-more"
				>{loadingMore ? 'Loading older chats…' : 'Load older chats'}</button
			>
		</div>
	{/if}
</main>

<style>
	.lq-chats {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: var(--lq-space-6);
		max-width: 1100px;
		margin: 0 auto;
		min-width: 0;
		width: 100%;
		box-sizing: border-box;
		/* The table's narrowest width (LqTable's minWidth): LqTable's default on wider screens,
		   none on a phone, where the table fits its frame instead of scrolling sideways. A
		   setting of this page, not a design token. */
		--all-chats-table-min: 640px;
		/* Fit “28 Sept 2020” on one line plus the cell padding on wider screens. */
		--all-chats-updated-width: 136px;
	}
	@media (max-width: 640px) {
		.lq-chats {
			padding: var(--lq-space-4);
			--all-chats-table-min: 0;
			--all-chats-updated-width: 76px;
		}
	}
	.lq-chats :global(.lq-chats-filters) {
		margin-top: -6px;
	}
	.lq-chats :global(.lq-chats-table .lq-table) {
		table-layout: fixed;
	}
	.lq-chats :global(.lq-chats-name-cell),
	.lq-chats :global(.lq-chats-matter-cell) {
		overflow: hidden;
	}
	.lq-chats-name {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}
	.lq-chats-link {
		min-width: 0;
		font-size: 14px;
		font-weight: 600;
		color: var(--lq-text);
		text-decoration: none;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		border-radius: var(--lq-radius-input);
	}
	.lq-chats-link:hover {
		text-decoration: underline;
	}
	.lq-chats-link:focus-visible,
	.lq-chats-clear:focus-visible,
	.lq-chats-more-btn:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-chats-matter {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 4px;
		min-width: 0;
		font-size: 13px;
		color: var(--lq-text-secondary);
	}
	.lq-chats-matter-line {
		display: flex;
		align-items: center;
		gap: 4px;
		min-width: 0;
		max-width: 100%;
	}
	.lq-chats-marks {
		display: flex;
	}
	.lq-chats-matter-name {
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.lq-chats-muted {
		font-size: 13px;
		color: var(--lq-text-tertiary);
		white-space: nowrap;
	}
	.lq-chats-date {
		font-size: 13px;
		color: var(--lq-text-secondary);
		white-space: nowrap;
	}
	/* The phone's second line under the title. Hidden (and so not read out) on wider screens,
	   where the Matter column carries it. */
	.lq-chats-phone-matter {
		display: none;
	}
	@media (max-width: 640px) {
		.lq-chats :global(.lq-chats-matter-col) {
			display: none;
		}
		/* The chat cell already supplies the gap. Leave room for the day and month,
		   and let an older date wrap before the year. */
		.lq-chats :global(.lq-chats-updated-col) {
			padding-inline-start: 0;
		}
		.lq-chats-date {
			white-space: normal;
		}
		.lq-chats-phone-matter {
			display: block;
			margin-top: 2px;
		}
		/* A long matter name wraps rather than being cut short: two matters that start alike
		   must still read differently. The privileged pill follows on the same line when it fits. */
		.lq-chats-phone-matter .lq-chats-matter {
			flex-direction: row;
			flex-wrap: wrap;
			align-items: center;
			gap: 2px 6px;
		}
		.lq-chats-phone-matter .lq-chats-matter-line {
			flex-wrap: wrap;
		}
		.lq-chats-phone-matter > .lq-chats-muted,
		.lq-chats-phone-matter .lq-chats-matter-name {
			white-space: normal;
			overflow-wrap: anywhere;
		}
		/* The pill moves to its own line rather than breaking its word. */
		.lq-chats-phone-matter .lq-chats-marks {
			flex-shrink: 0;
			white-space: nowrap;
		}
		/* A taller touch target for the title link (24 px); a long title still ends in an
		   ellipsis. */
		.lq-chats-link {
			line-height: 24px;
		}
	}
	.lq-chats-alert-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
	}
	.lq-chats-alert {
		margin: 0;
		padding: var(--lq-space-2) var(--lq-space-3);
		border-radius: var(--lq-radius-input);
		background: var(--lq-error-bg);
		border: 1px solid var(--lq-error-border);
		color: var(--lq-error-text);
		font-size: 13px;
	}
	.lq-chats-clear {
		all: unset;
		cursor: pointer;
		color: var(--lq-accent);
		text-decoration: underline;
		border-radius: var(--lq-radius-input);
	}
	.lq-chats-more {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
	}
	.lq-chats-more-btn {
		background: transparent;
		color: var(--lq-text);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		padding: 6px 14px;
		font-size: 13px;
		font-weight: 500;
		cursor: pointer;
	}
	.lq-chats-more-btn:hover:not(:disabled) {
		background: var(--lq-inset);
	}
	.lq-chats-more-btn:disabled {
		opacity: 0.6;
		cursor: default;
	}
</style>

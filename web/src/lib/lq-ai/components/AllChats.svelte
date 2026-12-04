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
	 */
	import { onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { chatsApi, projectsApi } from '../api';
	import type { Chat } from '../types';
	import { createListedChat } from '../chat/selection';
	import { chatHref } from '../run/links';
	import {
		CHATS_FIRST_PAGES,
		CHATS_PAGE_SIZE,
		CHAT_STATUS_OPTIONS,
		MATTER_ALL,
		chatMatter,
		chatStatusFrom,
		chatTitle,
		filterChats,
		loadChatPages,
		matterIndex,
		matterOptions,
		matterToRequest,
		partialListNote,
		type ChatMatterInfo,
		type ChatStatus
	} from '../chat/chatsList';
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

	let items: Chat[] = [];
	let nextCursor: string | null = null;
	/** What the rows on screen were loaded for. */
	let loadedStatus: ChatStatus = 'active';
	let loadedMatter: string | null = null;
	let firstLoad = true;
	let loading = false;
	let loadingMore = false;
	let error: string | null = null;
	/** The error is from "Load older chats" (Retry loads them again), not from the first pages. */
	let moreFailed = false;
	let now = Date.now();

	let matters = new Map<string, ChatMatterInfo>();
	let mattersLoaded = false;
	let mattersFailed = false;

	let query = '';
	let matter: string = initialMatter ?? MATTER_ALL;
	let updated = UPDATED_ANY;
	let status: string = 'active';
	let request = 0;

	function fetcher(status: ChatStatus, projectId: string | null) {
		return (cursor: string | undefined) =>
			chatsApi.listChats({
				project_id: projectId ?? undefined,
				archived: status === 'archived',
				cursor,
				limit: CHATS_PAGE_SIZE
			});
	}

	function describe(status: ChatStatus): string {
		return status === 'archived' ? 'archived chats' : 'chats';
	}

	/**
	 * Load the first pages for a status and matter. A failed load keeps the rows already shown and
	 * puts Status and Matter back to what they belong to, so the list never shows one set of chats
	 * under another's filters.
	 */
	async function load(nextStatus: ChatStatus, projectId: string | null): Promise<void> {
		const mine = ++request;
		loading = true;
		error = null;
		moreFailed = false;
		try {
			const got = await loadChatPages(fetcher(nextStatus, projectId), CHATS_FIRST_PAGES);
			if (mine !== request) return;
			items = got.items;
			nextCursor = got.nextCursor;
			loadedStatus = nextStatus;
			loadedMatter = projectId;
			now = Date.now();
		} catch (e) {
			if (mine !== request) return;
			error = `Couldn't load ${describe(nextStatus)}: ${e instanceof Error ? e.message : 'unknown error'}`;
			status = loadedStatus;
			if (matterToRequest(matter) !== loadedMatter) matter = loadedMatter ?? MATTER_ALL;
		} finally {
			if (mine === request) {
				loading = false;
				firstLoad = false;
			}
		}
	}

	async function loadMore(): Promise<void> {
		if (!nextCursor || loadingMore) return;
		const mine = request;
		const firstNew = items.length;
		loadingMore = true;
		error = null;
		moreFailed = false;
		try {
			const got = await loadChatPages(
				fetcher(loadedStatus, loadedMatter),
				CHATS_FIRST_PAGES,
				nextCursor,
				items.map((c) => c.id)
			);
			if (mine !== request) return;
			items = [...items, ...got.items];
			nextCursor = got.nextCursor;
			// Focus the first chat that arrived, if the filters show it.
			await tick();
			const added = items.slice(firstNew).find((c) => visible.some((v) => v.id === c.id));
			if (added) rowLink(added.id)?.focus();
		} catch (e) {
			if (mine !== request) return;
			error = `Couldn't load older ${describe(loadedStatus)}: ${e instanceof Error ? e.message : 'unknown error'}`;
			moreFailed = true;
		} finally {
			if (mine === request) loadingMore = false;
		}
	}

	function rowLink(id: string): HTMLElement | null {
		if (typeof document === 'undefined') return null;
		return document.querySelector<HTMLElement>(`[data-chat-link="${CSS.escape(id)}"]`);
	}

	function reloadIfNeeded(): void {
		const nextStatus = chatStatusFrom(status);
		const projectId = matterToRequest(matter);
		if (nextStatus !== loadedStatus || projectId !== loadedMatter || error)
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
	$: visible = filterChats(items, filters, now);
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

	/**
	 * Where "New chat" starts a chat: in the matter the list shows, when it shows one that is not
	 * archived (as "+ New Chat" did on `/lq-ai/chats?project_id=…`), otherwise outside any matter
	 * (as the sidebar's New does). The api refuses a chat in an archived matter.
	 */
	$: newChatMatter = newChatTarget(loadedMatter, matters);
	function newChatTarget(id: string | null, known: Map<string, ChatMatterInfo>): string | null {
		if (!id) return null;
		return known.get(id)?.archived ? null : id;
	}

	let creating = false;
	let createError: string | null = null;
	async function newChat(): Promise<void> {
		if (creating) return;
		creating = true;
		createError = null;
		try {
			const chat = await createListedChat(newChatMatter);
			await goto(chatHref(chat.id));
		} catch (e) {
			createError = `Couldn't start a chat: ${e instanceof Error ? e.message : 'unknown error'}`;
		} finally {
			creating = false;
		}
	}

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
	const shell = usePageShell({ title: 'All chats', actions: headerActions(false, false) });
	$: shell.header({ title: 'All chats', actions: headerActions(creating, newChatMatter !== null) });

	function matterTitle(m: ChatMatterInfo): string {
		const tier = tierFloorLabel(m.tierFloor);
		return [m.name, m.privileged ? 'Privileged' : null, tier, m.archived ? 'Archived' : null]
			.filter(Boolean)
			.join(' · ');
	}

	$: emptyText =
		loadedMatter !== null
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
				disabled={loading}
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
				disabled={loading}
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
				{complete ? emptyText : 'No chats in the newest pages loaded.'}
			</LqText>
		{:else if visible.length === 0}
			<LqText as="p" size="14" tone="secondary" data-testid="lq-ai-chats-empty-filtered">
				{complete ? 'No chats match.' : 'No loaded chats match.'}
				<button type="button" class="lq-chats-clear" on:click={clearFilters}>Clear filters</button>
			</LqText>
		{:else}
			<LqTable
				caption={loadedStatus === 'archived' ? 'Archived chats' : 'Chats'}
				size="sm"
				class="lq-chats-table"
				data-testid="lq-ai-chats-table"
			>
				<LqTable.Head>
					<LqTable.Row>
						<LqTable.Th>Chat</LqTable.Th>
						<LqTable.Th width="240px">Matter</LqTable.Th>
						<LqTable.Th width="104px" align="end">Updated</LqTable.Th>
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
							</LqTable.Th>
							<LqTable.Td class="lq-chats-matter-cell">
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
							</LqTable.Td>
							<LqTable.Td align="end">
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
			noun={loadedStatus === 'archived' ? 'archived chat' : 'chat'}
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
	}
	@media (max-width: 640px) {
		.lq-chats {
			padding: var(--lq-space-4);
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

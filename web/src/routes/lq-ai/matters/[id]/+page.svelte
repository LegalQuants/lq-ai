<script lang="ts">
	/**
	 * /lq-ai/matters/[id] — the matter page (boards #07 and #08; C22; interface-redesign P2.3).
	 *
	 * One centred column: the title block (name, Edit details, the ⋯ menu with Archive, slug and
	 * date, description, governance marks), the message box that starts a chat in the matter, then
	 * Chats beside Files, Knowledge and Skills. The header reads "All matters / <matter>".
	 *
	 * Chats open on the chat screen (`/lq-ai/chats?id=…`), which no longer has a list column.
	 * The message box creates the chat in the matter (the same `POST /chats` the old "+ New" made)
	 * and opens it with the text in its message box, unsent: the model, the tier the matter
	 * requires, skills and files are chosen there, on the one send path. The Context proposals
	 * banner (#412) stays at the top of the page.
	 */
	import { page } from '$app/stores';
	import { onDestroy, onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { projectsApi, autonomousApi, preferencesApi, chatsApi } from '$lib/lq-ai/api';
	import type { ProjectContextProposalRead } from '$lib/lq-ai/api/autonomous';
	import type { Chat, Project } from '$lib/lq-ai/types';
	import MatterRailMetadata from '$lib/lq-ai/components/MatterRailMetadata.svelte';
	import MatterRailFiles from '$lib/lq-ai/components/MatterRailFiles.svelte';
	import MatterRailKnowledge from '$lib/lq-ai/components/MatterRailKnowledge.svelte';
	import MatterRailSkills from '$lib/lq-ai/components/MatterRailSkills.svelte';
	import MessageBox from '$lib/lq-ai/components/MessageBox.svelte';
	import { bannerVisible } from './proposal-helpers';
	import { createProposalInbox } from './proposal-inbox';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import LqTitle from '$lib/lq-ai/components/shared/LqTitle.svelte';
	import { usePageShell } from '$lib/lq-ai/rightSidebar';
	import { createListedChat } from '$lib/lq-ai/chat/selection';
	import { chatTitle } from '$lib/lq-ai/chat/chatsList';
	import { runningStarts } from '$lib/lq-ai/chat/startChat';
	import { boxBusy } from '$lib/lq-ai/chat/boxStart';
	import { matterCallbacks, createMatterBoxStart, matterStartKey } from '$lib/lq-ai/matters/matterBoxStart';
	import BoxStartAlert from '$lib/lq-ai/components/BoxStartAlert.svelte';
	import { chatHref } from '$lib/lq-ai/run/links';
	import { listDate } from '$lib/lq-ai/lists/updated';
	import {
		matterBoxChip,
		matterBoxPlaceholder,
		matterTierNote,
		openMatterFailure
	} from '$lib/lq-ai/matters/mattersList';

	let matter: Project | null = null;
	let loading = true;
	let error: string | null = null;
	let mounted = false;
	let matterRequest = 0;
	let callbacks: ReturnType<typeof matterCallbacks>;
	$: matterId = $page.params.id;

	// The header: "All matters / <matter>" once the matter is in (S2-1 breadcrumb).
	const shell = usePageShell({ title: 'Matter' });
	$: shell.header(
		matter
			? { title: matter.name, breadcrumb: [{ label: 'All matters', href: '/lq-ai/matters' }] }
			: { title: 'Matter', breadcrumb: [{ label: 'All matters', href: '/lq-ai/matters' }] }
	);

	// ---- the matter's chats (every author's: the api lists them for a matter the caller can read)
	let chats: Chat[] = [];
	let chatsState: 'loading' | 'ready' | 'error' = 'loading';
	let chatsRequest = 0;
	let now = Date.now();

	async function loadChats(id: string): Promise<void> {
		const mine = ++chatsRequest;
		chatsState = 'loading';
		try {
			const list = await chatsApi.listAllChats({ project_id: id });
			if (!mounted || mine !== chatsRequest) return;
			chats = list;
			now = Date.now();
			chatsState = 'ready';
		} catch (e) {
			console.error('lq-ai: failed to load matter chats', e);
			if (mounted && mine === chatsRequest) chatsState = 'error';
		}
	}

	// ---- the message box: start a chat in this matter (matters/matterBoxStart.ts): one chat at a
	// time per matter for as long as its request runs, created before its text is left for it, then
	// opened; once this page has left the matter, neither. Read-only while the chat is created.
	let box: MessageBox;
	const start = createMatterBoxStart({
		matter: () => matter,
		createChat: createListedChat,
		navigate: (href) => goto(href),
		focusBox: () => box?.focus(),
		onStranded: (chat) => {
			chats = [chat, ...chats];
		}
	});
	const draft = start.draft;
	const startState = start.state;
	onDestroy(start.destroy);
	$: startBusy = boxBusy($startState, $runningStarts, matterStartKey(matter));

	const inbox = createProposalInbox({
		getOptIn: async () => {
			// The shared initializer retains cache on failure; this inbox requires fresh opt-in.
			return (await preferencesApi.getPreferences()).autonomous_enabled;
		},
		list: (id, limit, offset) => autonomousApi.listProposals('proposed', id, limit, offset),
		accept: autonomousApi.acceptProposal,
		reject: autonomousApi.rejectProposal,
		onAccepted: async (id, isCurrent) => {
			const refreshed = await projectsApi.getProject(id);
			if (mounted && isCurrent() && matterId === id) matter = refreshed;
		}
	});
	$: proposals = $inbox.proposals;
	$: proposalError = $inbox.error;
	$: proposalSuccess = $inbox.success;
	$: proposalPendingIds = new Map(Object.entries($inbox.pending));
	$: showProposalBanner = bannerVisible(
		$inbox.enabled,
		$inbox.totalCount,
		proposalError !== null || proposalSuccess !== null
	);

	async function loadMatter(id: string | undefined) {
		if (!id) return;
		const request = ++matterRequest;
		callbacks = matterCallbacks(
			id,
			() => mounted && request === matterRequest && matterId === id,
			(next) => { matter = next; },
			() => void goto('/lq-ai/matters')
		);
		loading = true;
		error = null;
		if (matter?.id !== id) {
			matter = null;
			chats = [];
			start.reset();
		}
		try {
			const next = await projectsApi.getProject(id);
			if (mounted && request === matterRequest && matterId === id) matter = next;
		} catch (e) {
			if (mounted && request === matterRequest && matterId === id) {
				error = openMatterFailure(e);
			}
		} finally {
			if (mounted && request === matterRequest && matterId === id) loading = false;
		}
	}

	function handleRejectProposal(proposal: ProjectContextProposalRead) {
		if (proposalPendingIds.has(proposal.id)) return;
		if (confirm('Reject this proposal? The suggested context will be discarded.')) {
			void inbox.reject(proposal.id);
		}
	}

	// The page is reused on A → B navigation. Reset both loaders for every id.
	$: if (mounted && matterId) {
		void loadMatter(matterId);
		void loadChats(matterId);
		void inbox.setMatter(matterId);
	}
	onMount(() => {
		mounted = true;
		return () => {
			mounted = false;
			++matterRequest;
			++chatsRequest;
			inbox.destroy();
		};
	});
	$: archived = !!matter?.archived_at;
	$: chip = matter ? matterBoxChip(matter) : null;
	$: tierNote = matter ? matterTierNote(matter.minimum_inference_tier) : null;
</script>

{#if loading && !matter}
	<LqText as="p" size="14" tone="secondary" role="status" style="padding: var(--lq-space-6);">
		Loading matter…
	</LqText>
{:else if error || !matter}
	<div class="matter-failed">
		<p class="matter-alert" role="alert">{error ?? 'This matter could not be loaded.'}</p>
		<a href="/lq-ai/matters">All matters</a>
	</div>
{:else}
	<div class="matter-page">
		{#if showProposalBanner}
			<section class="proposal-banner" aria-label="Context proposals">
				<header class="proposal-banner-header">
					<LqTitle
						order={2}
						size="16"
						weight="semibold"
						tone="primary"
						class="proposal-banner-title">Context proposals</LqTitle
					>
					{#if proposals.length > 0}
						<LqText as="span" size="12" tone="secondary" class="proposal-banner-count">
							{$inbox.totalCount} pending — showing {proposals.length}. Accept to append to this
							matter's context, or reject to discard.
						</LqText>
					{/if}
				</header>

				{#if proposalError}
					<div class="proposal-message proposal-message--error" role="alert">{proposalError}</div>
				{/if}
				{#if proposalSuccess}
					<div class="proposal-message proposal-message--success" role="status">
						{proposalSuccess}
					</div>
				{/if}

				{#if proposals.length > 0}
					<ul class="proposal-list" aria-label="Pending context proposals">
						{#each proposals as proposal (proposal.id)}
							{@const pending = proposalPendingIds.get(proposal.id)}
							<li class="proposal-row">
								<div class="proposal-body">
									<p class="proposal-text">{proposal.suggested_md}</p>
									<LqText as="span" size="12" tone="secondary" class="proposal-date">
										Proposed {new Date(proposal.created_at).toLocaleDateString()}
									</LqText>
								</div>
								<div class="proposal-actions">
									<button
										type="button"
										class="proposal-button proposal-button--primary"
										on:click={() => inbox.accept(proposal.id)}
										disabled={!!pending}
									>
										{pending === 'accepting' ? 'Accepting...' : 'Accept'}
									</button>
									<button
										type="button"
										class="proposal-button proposal-button--danger"
										on:click={() => handleRejectProposal(proposal)}
										disabled={!!pending}
									>
										{pending === 'rejecting' ? 'Rejecting...' : 'Reject'}
									</button>
								</div>
							</li>
						{/each}
					</ul>
				{/if}
				{#if $inbox.nextOffset < $inbox.totalCount}
					<button
						type="button"
						class="proposal-button"
						disabled={$inbox.loading ||
							$inbox.loadingMore ||
							Object.keys($inbox.pending).length > 0}
						on:click={() => inbox.loadMore()}
					>
						{$inbox.loadingMore ? 'Loading...' : 'Load more proposals'}
					</button>
				{/if}
			</section>
		{/if}

		<div class="matter-column">
			<MatterRailMetadata
				{matter}
				onMatterUpdate={callbacks.update}
				onMatterArchived={callbacks.archived}
			/>

			{#if archived}
				<LqText as="p" size="13" tone="secondary" data-testid="matter-archived-note">
					This matter is archived. Its chats, files, knowledge and skills stay readable; new
					chats cannot start in it.
				</LqText>
			{:else}
				<div class="matter-start" data-testid="matter-start">
					<MessageBox
						bind:this={box}
						bind:value={$draft}
						label="Start a chat in this matter"
						placeholder={matterBoxPlaceholder(matter)}
						minRows={2}
						{chip}
						chipTitle={chip ? 'Every new chat in this matter starts with these on.' : null}
						readonly={startBusy}
						sendDisabled={!$draft.trim() || startBusy}
						sending={startBusy}
						sendLabel="Open in a new chat"
						onSend={() => void start.activate()}
						on:keydown={start.keydown}
					/>
					<LqText as="p" size="12.5" tone="tertiary" class="matter-start-note">
						Your text opens in a new chat in this matter, where you choose the model and send it.{#if tierNote}
							{' '}{tierNote}{/if}
					</LqText>
					<BoxStartAlert error={$startState.error} stranded={$startState.stranded} />
				</div>
			{/if}

			<div class="matter-grid">
				<section class="matter-chats" aria-labelledby="matter-chats-title" data-testid="matter-chats">
					<LqTitle order={3} size="16" weight="semibold" tone="primary" class="matter-section-title">
						<span id="matter-chats-title">Chats</span>
						{#if chatsState === 'ready'}<span class="matter-count">{chats.length}</span>{/if}
					</LqTitle>
					{#if chatsState === 'loading' && chats.length === 0}
						<LqText as="p" size="13" tone="tertiary" role="status">Loading chats…</LqText>
					{:else if chatsState === 'error'}
						<div class="matter-chats-error">
							<p class="matter-alert" role="alert">Couldn't load this matter's chats.</p>
							<button type="button" class="matter-retry" on:click={() => loadChats(matter?.id ?? '')}
								>Retry</button
							>
						</div>
					{:else if chats.length === 0}
						<LqText as="p" size="13" tone="secondary" data-testid="matter-chats-empty">
							No chats yet.{#if !archived}{' '}Start one in the box above.{/if}{#if tierNote}
								{' '}{tierNote}{/if}
						</LqText>
					{/if}
					{#if chats.length > 0 && chatsState !== 'error'}
						<ul class="matter-chat-list">
							{#each chats as chat (chat.id)}
								<li>
									<a
										class="matter-chat"
										href={chatHref(chat.id)}
										data-testid={`matter-chat-${chat.id}`}
									>
										<span class="matter-chat-title" title={chatTitle(chat)}>{chatTitle(chat)}</span>
										<time class="matter-chat-date" datetime={chat.updated_at}
											>{listDate(chat.updated_at, now)}</time
										>
									</a>
								</li>
							{/each}
						</ul>
					{/if}
				</section>

				<div class="matter-side">
					<MatterRailFiles {matter} onMatterUpdate={callbacks.update} />
					<MatterRailKnowledge {matter} onMatterUpdate={callbacks.update} />
					<MatterRailSkills {matter} onMatterUpdate={callbacks.update} />
				</div>
			</div>
		</div>
	</div>
{/if}

<style>
	.matter-page {
		display: flex;
		flex-direction: column;
		min-height: 0;
	}

	/* One centred column (board #07). */
	.matter-column {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-6);
		width: 100%;
		max-width: 880px;
		margin: 0 auto;
		padding: var(--lq-space-6);
		box-sizing: border-box;
		min-width: 0;
	}

	.matter-start {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-2);
	}

	.matter-start :global(.matter-start-note) {
		margin: 0 var(--lq-space-3);
	}

	/* Chats beside Files, Knowledge and Skills; stacked on a narrow screen. */
	.matter-grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: var(--lq-space-6);
		align-items: start;
	}

	.matter-side {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-5);
		min-width: 0;
	}

	.matter-chats {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-2);
		min-width: 0;
	}

	.matter-chats :global(.matter-section-title) {
		margin: 0;
		display: flex;
		align-items: baseline;
		gap: var(--lq-space-2);
	}

	.matter-count {
		font-size: 13px;
		font-weight: 400;
		color: var(--lq-text-tertiary);
	}

	.matter-chat-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.matter-chat {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--lq-space-3);
		padding: var(--lq-space-2) var(--lq-space-3);
		border-radius: var(--lq-radius-input);
		color: var(--lq-text);
		text-decoration: none;
		min-width: 0;
	}

	.matter-chat:hover {
		background: var(--lq-inset);
	}

	.matter-chat:focus-visible,
	.matter-retry:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}

	.matter-chat-title {
		min-width: 0;
		font-size: 14px;
		font-weight: 500;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.matter-chat-date {
		flex-shrink: 0;
		font-size: 12.5px;
		color: var(--lq-text-tertiary);
	}

	.matter-chats-error {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--lq-space-2);
	}

	.matter-retry {
		background: transparent;
		color: var(--lq-text);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		padding: 4px 12px;
		font-size: 13px;
		cursor: pointer;
	}

	.matter-alert {
		margin: 0;
		padding: var(--lq-space-2) var(--lq-space-3);
		border-radius: var(--lq-radius-input);
		background: var(--lq-error-bg);
		border: 1px solid var(--lq-error-border);
		color: var(--lq-error-text);
		font-size: 13px;
	}

	.matter-failed {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--lq-space-3);
		padding: var(--lq-space-6);
	}

	@media (max-width: 860px) {
		.matter-grid {
			grid-template-columns: minmax(0, 1fr);
		}
	}

	@media (max-width: 640px) {
		.matter-column {
			padding: var(--lq-space-4);
			gap: var(--lq-space-5);
		}
	}

	/* The smallest phones (320 px): the left strip keeps 48 px, so the column's side padding
	   would leave the message box's textarea about 200 px wide. The column's sides narrow to
	   8 px and the box runs to the main area's edges, leaving it 240 px or more. */
	@media (max-width: 360px) {
		.matter-column {
			padding-left: var(--lq-space-2);
			padding-right: var(--lq-space-2);
		}
		.matter-start {
			margin-left: calc(-1 * var(--lq-space-2));
			margin-right: calc(-1 * var(--lq-space-2));
		}
	}

	/* ------------------------------------------------------------------ */
	/* DE-323 — context-proposal inbox banner                             */
	/* ------------------------------------------------------------------ */

	.proposal-banner {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-2);
		padding: var(--lq-space-3) var(--lq-space-4);
		border-bottom: 1px solid var(--lq-border);
		background: var(--lq-surface);
		flex-shrink: 0;
		max-height: min(40vh, 24rem);
		overflow-y: auto;
	}

	.proposal-banner-header {
		display: flex;
		align-items: baseline;
		gap: var(--lq-space-3);
		flex-wrap: wrap;
	}

	.proposal-banner-header :global(.proposal-banner-title) {
		margin: 0;
	}

	.proposal-message {
		padding: var(--lq-space-2) var(--lq-space-3);
		border-radius: var(--lq-radius-input);
		font-size: 13px;
	}

	.proposal-message--error {
		background: var(--lq-error-bg);
		color: var(--lq-error-text);
		border: 1px solid var(--lq-error-border);
	}

	.proposal-message--success {
		background: var(--lq-success-bg);
		color: var(--lq-success-text);
		border: 1px solid var(--lq-success-border);
	}

	.proposal-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-2);
	}

	.proposal-row {
		display: flex;
		align-items: flex-start;
		gap: var(--lq-space-3);
		padding: var(--lq-space-2) var(--lq-space-3);
		border: 1px solid var(--lq-border);
		border-left: 3px solid var(--lq-accent);
		border-radius: 0 var(--lq-radius-input) var(--lq-radius-input) 0;
		background: var(--lq-surface-hover);
	}

	.proposal-body {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-1);
	}

	.proposal-text {
		margin: 0;
		font-size: 13px;
		line-height: 1.5;
		color: var(--lq-text);
		white-space: pre-wrap;
		word-break: break-word;
	}

	.proposal-actions {
		display: flex;
		gap: var(--lq-space-2);
		flex-shrink: 0;
	}

	.proposal-button {
		padding: var(--lq-space-1) var(--lq-space-3);
		border-radius: var(--lq-radius-pill);
		font-size: 13px;
		cursor: pointer;
		border: 1px solid var(--lq-border);
		background: transparent;
		color: var(--lq-text);
		transition: background 0.1s;
		white-space: nowrap;
	}

	.proposal-button:hover:not(:disabled) {
		background: var(--lq-surface-hover);
	}

	.proposal-button--primary {
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		border-color: var(--lq-accent);
	}

	.proposal-button--primary:hover:not(:disabled) {
		opacity: 0.9;
		background: var(--lq-accent);
	}

	.proposal-button--danger {
		color: var(--lq-error-text);
		border-color: var(--lq-error-border);
	}

	.proposal-button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	@media (max-width: 1279px) {
		.proposal-banner {
			max-height: min(25vh, 10rem);
		}
	}
</style>

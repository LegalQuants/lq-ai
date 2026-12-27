<script lang="ts">
	/**
	 * /lq-ai/knowledge/[id] — a knowledge base's page under Customise (board
	 * #14; C29, C51; interface-redesign P2.5). The header shows "Customise /
	 * Knowledge / name"; the page shows the name with a ⋯ menu (Archive or
	 * Unarchive, Delete), the description and the counts line, a note when
	 * some embeddings failed, a search row with "Add document" at its end,
	 * and the documents with a ⋯ menu (Detach) per row.
	 *
	 * The calls are the ones the page made before the redesign:
	 *  - load: `GET /knowledge-bases/{id}` and `GET /knowledge-bases/{id}/files`;
	 *  - Add document: one file → `POST /files` → wait for it to be ready
	 *    (every second, up to 30 tries) → `POST /knowledge-bases/{id}/files`
	 *    → reload;
	 *  - Detach: `DELETE /knowledge-bases/{id}/files/{file_id}`, then the
	 *    base again for its counts;
	 *  - Archive / Unarchive: `PATCH /knowledge-bases/{id}` with `archived`;
	 *  - Delete: `DELETE /knowledge-bases/{id}` (a soft delete), then back to
	 *    the list.
	 * Each of Detach, Archive, Unarchive and Delete confirms first, as the
	 * browser dialogs did, now inside its ⋯ menu with the same wording.
	 */
	import { page } from '$app/stores';
	import { onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { IconPlus } from '@tabler/icons-svelte';

	import {
		getKnowledgeBase,
		listKnowledgeBaseFiles,
		attachFileToKB,
		detachFileFromKB
	} from '$lib/lq-ai/api/knowledgeBases';
	import { uploadFile, getFile } from '$lib/lq-ai/api/files';
	import { apiRequest, LQAIApiError } from '$lib/lq-ai/api/client';
	import type { KnowledgeBase as KB, KnowledgeBaseFile as KBFile } from '$lib/lq-ai/types';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import LqToneIcon from '$lib/lq-ai/components/shared/LqToneIcon.svelte';
	import LqRowMenu from '$lib/lq-ai/components/shared/LqRowMenu.svelte';
	import LqSearchRow from '$lib/lq-ai/components/shared/LqSearchRow.svelte';
	import LqListCount from '$lib/lq-ai/components/shared/LqListCount.svelte';
	import type { LqRowMenuItem } from '$lib/lq-ai/components/shared/types';
	import KnowledgeDocumentTable from '$lib/lq-ai/components/KnowledgeDocumentTable.svelte';
	import KnowledgeBaseUsage from '$lib/lq-ai/components/KnowledgeBaseUsage.svelte';
	import { usePageShell } from '$lib/lq-ai/rightSidebar';
	import { customiseBreadcrumb } from '$lib/lq-ai/nav';
	import {
		ARCHIVED_NOTE,
		EMBED_ISSUE_BODY,
		archiveConfirmTitle,
		deleteConfirmTitle,
		detachConfirmTitle,
		embedIssueCount,
		embedIssueTitle,
		kbDeleteEntry,
		kbMenuActions,
		kbMetaLine,
		kbTakesFile,
		KB_CHANGING_NOTE,
		knowledgeBaseTitle,
		matchesDocSearch,
		sortFiles,
		uploadFailureMessage,
		waitForFileReady
	} from '$lib/lq-ai/knowledge/knowledgeBasePage';
	import { LAST_USED_ANY, nextKnowledgeRefresh } from '$lib/lq-ai/knowledge/knowledgeList';

	let pageRoot: HTMLDivElement;
	let kb: KB | null = null;
	let files: KBFile[] = [];
	let loadError: string | null = null;
	let actionError: string | null = null;
	let loading = false;

	let uploading = false;
	let uploadStatus: string | null = null;
	let fileInput: HTMLInputElement | null = null;

	let archiving = false;
	let deleting = false;

	let query = '';

	$: kbId = $page.params.id;
	$: sortedFiles = sortFiles(files);
	$: visibleFiles = sortedFiles.filter((f) => matchesDocSearch(f, query));
	$: embedIssues = embedIssueCount(files);
	$: archived = Boolean(kb?.archived_at);
	// Archive, Unarchive or Delete confirmed and not yet answered: no new document until it is.
	$: changing = archiving || deleting;
	$: addBlocked = !kb || !kbTakesFile(kb, changing);

	async function load(): Promise<void> {
		if (!kbId) return;
		loading = true;
		loadError = null;
		try {
			const [kbRow, fileRows] = await Promise.all([
				getKnowledgeBase(kbId),
				listKnowledgeBaseFiles(kbId)
			]);
			kb = kbRow;
			files = fileRows;
		} catch (e) {
			console.error('lq-ai/knowledge/[id]: load failed', e);
			loadError =
				e instanceof LQAIApiError
					? e.message
					: e instanceof Error
						? e.message
						: 'Failed to load knowledge base.';
		} finally {
			loading = false;
		}
	}

	/**
	 * Wait briefly for the C5 ingest pipeline to flip the file from
	 * `pending` / `processing` to `ready` so the attach POST doesn't
	 * 422. Polls every 1s up to ~30s; gives up gracefully on timeout
	 * (the file row remains uploaded but unattached — operator can
	 * retry by uploading again or attach via the matter rail later).
	 * Best-effort UX shim; the backend's authoritative ingest path is
	 * unchanged. The loop is `waitForFileReady` (unit-tested).
	 */
	function waitForReady(fileId: string): Promise<boolean> {
		return waitForFileReady(
			async () => (await getFile(fileId)).ingestion_status,
			(ms) => new Promise((r) => setTimeout(r, ms)),
			30,
			1000
		);
	}

	async function handleFileSelected(e: Event): Promise<void> {
		const inputEl = e.target as HTMLInputElement;
		const picked = inputEl.files?.[0];
		// An archived base takes no file, nor one changing under a confirmed Archive
		// or Delete: stop before it is uploaded and left loose. The picker may have
		// opened before the change was confirmed, so the button alone is not enough.
		if (!picked || !kb || !kbTakesFile(kb, archiving || deleting)) {
			if (picked && kb && !kb.archived_at) {
				actionError = uploadFailureMessage(picked.name, KB_CHANGING_NOTE);
			}
			inputEl.value = '';
			return;
		}

		uploading = true;
		uploadStatus = `Uploading ${picked.name}…`;
		actionError = null;
		try {
			const meta = await uploadFile(picked);
			uploadStatus = `Indexing ${picked.name}…`;
			const ready = await waitForReady(meta.id);
			if (!ready) {
				actionError = uploadFailureMessage(
					picked.name,
					"Upload finished but ingestion didn't complete in time. Refresh in a moment to retry the attach."
				);
				uploadStatus = null;
				return;
			}
			uploadStatus = `Attaching ${picked.name}…`;
			await attachFileToKB(kb.id, meta.id);
			uploadStatus = null;
			await load();
		} catch (err) {
			console.error('lq-ai/knowledge/[id]: upload+attach failed', err);
			// An LQAIApiError is an Error too.
			actionError = uploadFailureMessage(
				picked.name,
				err instanceof Error ? err.message : 'Upload failed.'
			);
			uploadStatus = null;
		} finally {
			uploading = false;
			if (inputEl) inputEl.value = '';
		}
	}

	/** Detach a file; true when the server call succeeded. */
	async function handleDetach(file: KBFile): Promise<boolean> {
		if (!kb) return false;
		actionError = null;
		try {
			await detachFileFromKB(kb.id, file.id);
			files = files.filter((f) => f.id !== file.id);
			// Refresh the KB row so file_count / chunk_count stay accurate.
			try {
				kb = await getKnowledgeBase(kb.id);
			} catch {
				/* counts will recover on next full load */
			}
			return true;
		} catch (e) {
			actionError = e instanceof Error ? e.message : 'Failed to detach file.';
			return false;
		}
	}

	async function handleArchiveToggle(): Promise<void> {
		if (!kb) return;
		const wantArchived = !kb.archived_at;
		archiving = true;
		actionError = null;
		try {
			const updated = await apiRequest<KB>(`/knowledge-bases/${encodeURIComponent(kb.id)}`, {
				method: 'PATCH',
				body: { archived: wantArchived }
			});
			kb = updated;
		} catch (e) {
			actionError = e instanceof Error ? e.message : 'Failed to update archive state.';
		} finally {
			archiving = false;
		}
	}

	async function handleDelete(): Promise<void> {
		if (!kb) return;
		deleting = true;
		actionError = null;
		try {
			await apiRequest<void>(`/knowledge-bases/${encodeURIComponent(kb.id)}`, {
				method: 'DELETE'
			});
			void goto('/lq-ai/knowledge');
		} catch (e) {
			actionError = e instanceof Error ? e.message : 'Failed to delete KB.';
			deleting = false;
		}
	}

	// The base's ⋯ menu: what the two header buttons did, each confirming
	// in the menu with the old dialog's wording. Busy while either runs.
	// An upload in progress counts too: archiving or deleting under it leaves the file unattached.
	$: kbMenuItems = kb
		? kbMenuActions(kb).map((action): LqRowMenuItem => {
				const busy = archiving || deleting || uploading;
				if (action === 'delete') {
					return {
						id: 'delete',
						...kbDeleteEntry(kb as KB, busy),
						destructive: true,
						confirmTitle: deleteConfirmTitle(kb as KB),
						confirmLabel: 'Delete',
						onSelect: () => void handleDelete()
					};
				}
				const label = action === 'archive' ? 'Archive' : 'Unarchive';
				return {
					id: action,
					label,
					confirm: true,
					destructive: action === 'archive',
					disabled: busy,
					confirmTitle: archiveConfirmTitle(kb as KB),
					confirmLabel: label,
					onSelect: () => void handleArchiveToggle()
				};
			})
		: [];

	function docMenuItems(file: KBFile, disabled: boolean): LqRowMenuItem[] {
		return [
			{
				id: 'detach',
				label: 'Detach',
				disabled,
				destructive: true,
				confirmTitle: detachConfirmTitle(file),
				confirmLabel: 'Detach',
				onSelect: () => void detachAndMoveFocus(file)
			}
		];
	}

	// A new function when the archived state changes, so the rows redraw.
	$: menuItemsFor = (file: KBFile) => docMenuItems(file, archived);

	/**
	 * A confirmed Detach. Once the server has removed it the row goes, and
	 * focus moves to the next row's menu, else the previous one, else the
	 * search box. If the call fails the row stays, and so does focus (the
	 * menu returns it to the row's button), beside the error.
	 */
	async function detachAndMoveFocus(file: KBFile): Promise<void> {
		const baseId = kbId;
		const ids = visibleFiles.map((f) => f.id);
		const at = ids.indexOf(file.id);
		const next = ids[at + 1] ?? ids[at - 1] ?? null;
		const detached = await handleDetach(file);
		if (!detached) return;
		await tick();
		// The user may have moved on during DELETE or the count refresh.
		if (baseId !== kbId || !pageRoot?.isConnected) return;
		const focused = document.activeElement;
		if (focused?.isConnected && focused !== document.body) return;
		const target =
			next && next !== file.id
				? pageRoot.querySelector<HTMLElement>(
						`[data-testid="lq-ai-knowledge-doc-menu"][data-doc-id="${CSS.escape(next)}"]`
					)
				: null;
		const search = pageRoot.querySelector<HTMLElement>(
			'[data-testid="lq-ai-knowledge-doc-search"]'
		);
		(target ?? search)?.focus();
	}

	/** Clear the search; the button goes, so focus moves to the search box. */
	async function clearSearch(): Promise<void> {
		query = '';
		await tick();
		pageRoot.querySelector<HTMLElement>('[data-testid="lq-ai-knowledge-doc-search"]')?.focus();
	}

	function pickFile(): void {
		fileInput?.click();
	}

	// "Today" on Last used is judged against this clock, which moves on at local
	// midnight and when the tab comes back, as the list's does (W076).
	let now = new Date();
	let clockTimer: ReturnType<typeof setTimeout> | undefined;
	let mounted = false;

	function refreshClock(): void {
		now = new Date();
	}

	$: if (mounted) {
		clearTimeout(clockTimer);
		clockTimer = setTimeout(refreshClock, nextKnowledgeRefresh([], LAST_USED_ANY, now));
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

	// The page title in the shell header, under "Customise / <area>" (S2-2, P2.4a).
	const pageShell = usePageShell();
	$: pageShell.header({
		// An archived base says so in its heading, as the pill does in the page.
		title: knowledgeBaseTitle(kb),
		breadcrumb: customiseBreadcrumb('knowledge')
	});
</script>

<div bind:this={pageRoot} class="lq-kb-page" data-testid="lq-ai-knowledge-detail-page">
	{#if loadError}
		<p class="lq-kb-alert" role="alert">Couldn't load knowledge base: {loadError}</p>
	{:else if loading && !kb}
		<LqText as="p" size="14" tone="secondary">Loading knowledge base…</LqText>
	{:else if kb}
		<div class="lq-kb-head">
			<div class="lq-kb-title-row">
				<!-- The header's h1 is the name; this is the board's large title. -->
				<div class="lq-kb-title-wrap">
					<p class="lq-kb-title" aria-hidden="true">{kb.name}</p>
					{#if kb.archived_at}
						<span class="lq-kb-archived" data-testid="lq-ai-knowledge-archived-pill">Archived</span>
					{/if}
				</div>
				<LqRowMenu
					rowId={kb.id}
					subject={kb.name}
					variant="outline"
					items={kbMenuItems}
					class="lq-kb-menu"
					data-testid="lq-ai-knowledge-actions-menu"
				/>
			</div>
			{#if kb.description}
				<p class="lq-kb-desc">{kb.description}</p>
			{/if}
			<p class="lq-kb-meta" data-testid="lq-ai-knowledge-meta">{kbMetaLine(kb)}</p>
			<KnowledgeBaseUsage {kb} {now} />
		</div>

		{#if actionError}
			<p class="lq-kb-alert" role="alert">{actionError}</p>
		{/if}

		{#if archived}
			<div class="lq-kb-note" data-testid="lq-ai-knowledge-archived-note">
				<LqToneIcon tone="warning" size={18} />
				<div class="lq-kb-note-text">
					<span class="lq-kb-note-body" id="lq-kb-archived-note">{ARCHIVED_NOTE}</span>
				</div>
			</div>
		{/if}

		{#if embedIssues > 0}
			<div class="lq-kb-note" data-testid="lq-ai-knowledge-embed-note">
				<LqToneIcon tone="warning" size={18} />
				<div class="lq-kb-note-text">
					<span class="lq-kb-note-title">{embedIssueTitle(embedIssues)}</span>
					<span class="lq-kb-note-body">{EMBED_ISSUE_BODY}</span>
				</div>
			</div>
		{/if}

		<LqSearchRow
			label="Search documents"
			bind:value={query}
			class="lq-kb-search"
			data-testid="lq-ai-knowledge-doc-search"
		>
			<div slot="action" class="lq-kb-add">
				<button
					type="button"
					class="lq-kb-btn"
					on:click={pickFile}
					disabled={uploading || addBlocked}
					aria-describedby={archived ? 'lq-kb-archived-note' : undefined}
					data-testid="lq-ai-knowledge-upload-btn"
					><IconPlus size={14} stroke={2.2} aria-hidden="true" />{uploading
						? 'Adding…'
						: 'Add document'}</button
				>
				<input
					type="file"
					accept="application/pdf,.pdf,text/plain,text/markdown,.md,.markdown,.txt"
					bind:this={fileInput}
					on:change={handleFileSelected}
					class="lq-kb-file-input"
					data-testid="lq-ai-knowledge-upload-input"
				/>
			</div>
		</LqSearchRow>

		<!-- The upload's progress, as the button's label said before: uploading, indexing, attaching. -->
		<p
			class="lq-kb-progress"
			class:lq-kb-progress--idle={!uploadStatus}
			role="status"
			data-testid="lq-ai-knowledge-upload-status">{uploadStatus ?? ''}</p>

		{#if files.length === 0}
			<LqText as="p" size="14" tone="secondary" data-testid="lq-ai-knowledge-docs-empty">
				No documents yet. Add one to start this knowledge base. PDF, text and Markdown files.
			</LqText>
		{:else if visibleFiles.length === 0}
			<LqText as="p" size="14" tone="secondary" data-testid="lq-ai-knowledge-docs-empty-filtered">
				No documents match.
				<button type="button" class="lq-kb-inline" on:click={clearSearch}>Clear search</button>
			</LqText>
		{:else}
			<KnowledgeDocumentTable
				files={visibleFiles}
				{menuItemsFor}
			/>
		{/if}
		{#if files.length > 0}
			<LqListCount
				count={visibleFiles.length}
				noun="document"
				total={visibleFiles.length !== files.length ? files.length : undefined}
			/>
		{/if}
	{/if}
</div>

<style>
	/* #14: one centred 960 px column. */
	.lq-kb-page {
		width: 960px;
		max-width: 100%;
		box-sizing: border-box;
		margin: 0 auto;
		padding: var(--lq-space-8) var(--lq-space-6) var(--lq-space-6);
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-4);
		min-width: 0;
	}
	.lq-kb-head {
		display: flex;
		flex-direction: column;
		/* 6 px between name, description and counts (the board's); not on the scale. */
		gap: 6px;
		min-width: 0;
		margin-bottom: var(--lq-space-1);
	}
	.lq-kb-title-row {
		display: flex;
		align-items: flex-start;
		gap: var(--lq-space-3);
		min-width: 0;
	}
	/* The name and the Archived pill; the pill wraps under a long name. */
	.lq-kb-title-wrap {
		flex: 1 1 auto;
		min-width: 0;
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		gap: 6px var(--lq-space-3);
	}
	.lq-kb-title {
		margin: 0;
		min-width: 0;
		max-width: 100%;
		font-size: 28px;
		font-weight: 700;
		letter-spacing: -0.02em;
		line-height: 1.2;
		color: var(--lq-text);
		/* Break between words; only a word wider than the column breaks inside. */
		overflow-wrap: break-word;
	}
	.lq-kb-archived {
		flex: none;
		display: inline-flex;
		align-items: center;
		margin-top: 7px;
		padding: 2px 10px;
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		background: var(--lq-inset);
		color: var(--lq-text-tertiary);
		font-size: 12px;
		font-weight: 500;
	}
	.lq-kb-title-row :global(.lq-kb-menu) {
		flex: none;
		margin-top: 2px;
		margin-left: auto;
	}
	.lq-kb-desc {
		margin: 0;
		max-width: 70ch;
		font-size: 15px;
		color: var(--lq-text-secondary);
	}
	.lq-kb-meta {
		margin: 0;
		font-size: 13px;
		color: var(--lq-text-tertiary);
	}
	.lq-kb-note {
		display: flex;
		align-items: flex-start;
		gap: var(--lq-space-3);
		/* 14 px top and bottom (the board's note); not on the scale. */
		padding: 14px var(--lq-space-4);
		border: 1px solid var(--lq-warn-border);
		border-radius: var(--lq-radius-card);
		background: var(--lq-warn-soft);
	}
	.lq-kb-note-text {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
	}
	.lq-kb-note-title {
		font-size: 14px;
		font-weight: 600;
		color: var(--lq-text);
	}
	.lq-kb-note-body {
		font-size: 13px;
		line-height: 1.5;
		color: var(--lq-text-secondary);
	}
	.lq-kb-add {
		display: flex;
		align-items: center;
	}
	/* The board's 38 px pill, 6 px icon gap and 14 px sides: not on the scale. */
	.lq-kb-btn {
		height: 38px;
		box-sizing: border-box;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 0 14px;
		border: 1px solid var(--lq-accent);
		border-radius: var(--lq-radius-pill);
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		font: inherit;
		font-size: 13px;
		font-weight: 600;
		white-space: nowrap;
		cursor: pointer;
	}
	.lq-kb-btn:hover:not(:disabled) {
		opacity: 0.9;
	}
	.lq-kb-btn:disabled {
		opacity: 0.55;
		cursor: not-allowed;
	}
	.lq-kb-btn:focus-visible,
	.lq-kb-inline:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-kb-file-input {
		display: none;
	}
	.lq-kb-progress {
		/* Pulled up under the search row, halving the column gap. */
		margin: calc(-1 * var(--lq-space-2)) 0 0;
		font-size: 13px;
		color: var(--lq-text-secondary);
		overflow-wrap: anywhere;
	}
	/* Empty, it stays in the page (so its first message is announced) but out
	   of the layout, taking no gap. */
	.lq-kb-progress--idle {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: 0;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}
	.lq-kb-alert {
		margin: 0;
		padding: var(--lq-space-3);
		border: 1px solid var(--lq-error-border);
		border-radius: var(--lq-radius-input);
		background: var(--lq-error-bg);
		color: var(--lq-error-text);
		font-size: 14px;
	}
	.lq-kb-inline {
		all: unset;
		cursor: pointer;
		text-decoration: underline;
		color: var(--lq-text);
		border-radius: var(--lq-radius-input);
	}
	/* Phone width: the button wraps under the search box instead of squashing it. */
	@media (max-width: 640px) {
		.lq-kb-page {
			padding: var(--lq-space-5) var(--lq-space-4) var(--lq-space-4);
		}
		.lq-kb-title {
			font-size: 22px;
		}
		.lq-kb-archived {
			margin-top: 3px;
		}
		.lq-kb-page :global(.lq-kb-search) {
			flex-wrap: wrap;
		}
		.lq-kb-page :global(.lq-kb-search .lq-search-field) {
			flex: 1 1 100%;
		}
	}
</style>

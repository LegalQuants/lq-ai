<script lang="ts">
	/**
	 * /lq-ai/saved-prompts — the Saved prompts list under Customise (board #21;
	 * C29, C45, C48; interface-redesign P2.6). A search row with "New prompt" at
	 * its end, then one table: each prompt's name and tags, "Use in chat" and a
	 * ⋯ menu with Edit, Promote to skill, Export and Delete.
	 *
	 * The page makes the calls the old panel made, with the same bodies (see
	 * `$lib/lq-ai/savedPrompts/savedPromptsList.ts`). The chat's own panel
	 * (`SavedPromptsPanel`, Insert) is unchanged.
	 *
	 * "Use in chat" starts a new chat outside any matter (as All chats' "New
	 * chat" does), leaves the prompt for that chat only (`chat/composerPrefill`,
	 * session storage, never the address) and opens it, where it fills the
	 * message box, unsent (P2.3). One start at a time for the page, through the
	 * mechanism Home and the matter page use (`savedPrompts/useInChat.ts`).
	 */
	import { onDestroy, onMount, tick } from 'svelte';
	import { getCurrentUser } from '$lib/lq-ai/auth/store';
	import { goto } from '$app/navigation';
	import { IconPlus } from '@tabler/icons-svelte';

	import { createListedChat } from '$lib/lq-ai/chat/selection';
	import { stashComposerPrefill } from '$lib/lq-ai/chat/composerPrefill';
	import { runningStarts, singleFlight } from '$lib/lq-ai/chat/startChat';
	import { chatHref } from '$lib/lq-ai/run/links';
	import { createUseInChat, useInChatBusy } from '$lib/lq-ai/savedPrompts/useInChat';

	import { savedPromptsApi, userSkillsApi } from '$lib/lq-ai/api';
	import type { SavedPrompt } from '$lib/lq-ai/types';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import LqSearchRow from '$lib/lq-ai/components/shared/LqSearchRow.svelte';
	import LqListCount from '$lib/lq-ai/components/shared/LqListCount.svelte';
	import type { LqRowMenuItem } from '$lib/lq-ai/components/shared/types';
	import SavedPromptTable from '$lib/lq-ai/components/SavedPromptTable.svelte';
	import SavedPromptsAlerts from '$lib/lq-ai/components/SavedPromptsAlerts.svelte';
	import {
		EXPORT_LABEL,
		PROMOTE_LABEL,
		deleteConfirmTitle,
		filterSavedPrompts,
		skillMdDraft
	} from '$lib/lq-ai/savedPrompts/savedPromptsList';
	import {
		deletePrompt,
		loadPrompts,
		promotePrompt,
		savePrompt,
		type Reloaded,
		type SavedPromptsDeps
	} from '$lib/lq-ai/savedPrompts/savedPromptsFlow';

	// "Use in chat": the decisions are useInChat.ts's; these are the real steps of one start.
	const use = createUseInChat({
		steps: (text) => ({
			create: () => createListedChat(null),
			stash: (chatId) => stashComposerPrefill(chatId, text, getCurrentUser()?.id),
			open: (chat) => goto(chatHref(chat.id))
		}),
		focusButton: (promptId) =>
			document
				.querySelector<HTMLElement>(`[data-testid="lq-ai-saved-prompt-insert-${CSS.escape(promptId)}"]`)
				?.focus()
	});
	const useState = use.state;
	// A second press while this page's start runs does nothing (the key also holds across visits).
	const useInChat = singleFlight(use.activate);
	let alive = true;
	onDestroy(() => {
		alive = false;
		use.destroy();
	});
	$: useBusy = useInChatBusy($useState, $runningStarts);

	let prompts: SavedPrompt[] = [];
	/** True until the first load settles; a reload keeps the rows on screen. */
	let firstLoad = true;
	let loadError: string | null = null;
	let query = '';

	// The form. `editing.id` is the prompt being updated; null → a new prompt.
	interface EditState {
		id: string | null;
		name: string;
		prompt_text: string;
		tagsInput: string; // comma-separated UI representation
	}
	let editing: EditState | null = null;
	let saving = false;
	let deleting = false;
	let saveError: string | null = null;
	let nameInput: HTMLInputElement | null = null;

	let promoting: string | null = null;
	let promoteError: string | null = null;
	let deleteError: string | null = null;

	// The calls the old panel made, with the same bodies; the flows in
	// savedPromptsFlow.ts decide what each action does with them.
	const deps: SavedPromptsDeps = {
		list: () => savedPromptsApi.listSavedPrompts(),
		create: (body) => savedPromptsApi.createSavedPrompt(body),
		update: (id, body) => savedPromptsApi.updateSavedPrompt(id, body),
		remove: async (id) => {
			await savedPromptsApi.deleteSavedPrompt(id);
			// A failed refresh must not leave a deleted prompt available for use.
			prompts = prompts.filter((row) => row.id !== id);
		},
		promote: (body) => userSkillsApi.createUserSkill(body)
	};

	/** Take a (re)load: a new list replaces the rows; a failed one keeps them and says so. */
	function applyReload(reload: Reloaded | null): void {
		if (!reload) return;
		loadError = reload.loadError;
		if (reload.prompts) prompts = reload.prompts;
	}

	async function refresh(): Promise<void> {
		applyReload(await loadPrompts(deps));
		firstLoad = false;
	}

	onMount(() => {
		void refresh();
	});

	$: visiblePrompts = filterSavedPrompts(prompts, query);
	$: filtered = visiblePrompts.length !== prompts.length;

	function focusTestId(testId: string): void {
		document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.focus();
	}

	/** Where focus goes when the form closes: the control that opened it. */
	let formOpener: { kind: 'new' } | { kind: 'row'; id: string } = { kind: 'new' };

	async function openCreate(): Promise<void> {
		if (firstLoad || deleting || saving) return;
		editing = { id: null, name: '', prompt_text: '', tagsInput: '' };
		saveError = null;
		formOpener = { kind: 'new' };
		await tick();
		nameInput?.focus();
	}

	async function openEdit(prompt: SavedPrompt): Promise<void> {
		if (deleting || saving) return;
		editing = {
			id: prompt.id,
			name: prompt.name,
			prompt_text: prompt.prompt_text,
			tagsInput: prompt.tags.join(', ')
		};
		saveError = null;
		formOpener = { kind: 'row', id: prompt.id };
		await tick();
		nameInput?.focus();
	}

	/** After the form closes the list is back: focus returns to what opened the form. */
	async function returnFocusFromForm(): Promise<void> {
		await tick();
		const opener = formOpener;
		const rowMenu =
			opener.kind === 'row'
				? document.querySelector<HTMLElement>(`[data-prompt-menu="${CSS.escape(opener.id)}"]`)
				: null;
		if (rowMenu) rowMenu.focus();
		else focusTestId('lq-ai-saved-prompts-new');
	}

	function cancelEdit(): void {
		editing = null;
		saveError = null;
		void returnFocusFromForm();
	}

	async function save(): Promise<void> {
		if (!editing || saving) return;
		saving = true;
		saveError = null;
		const out = await savePrompt(deps, editing);
		saving = false;
		saveError = out.saveError;
		applyReload(out.reload);
		if (out.close) {
			editing = null;
			void returnFocusFromForm();
		}
	}

	/** Focus what an action named once the page has drawn its result. */
	async function focusAfter(testId: string | null): Promise<void> {
		if (!testId || !alive) return;
		await tick();
		if (alive) focusTestId(testId);
	}

	async function remove(prompt: SavedPrompt): Promise<void> {
		// Keep writes serialized through their list refresh so older rows cannot return.
		if (deleting || editing) return;
		deleting = true;
		// A new action replaces the last one's error, so only the current one shows.
		deleteError = null;
		promoteError = null;
		const out = await deletePrompt(deps, prompt);
		deleting = false;
		if (!alive) return;
		deleteError = out.deleteError;
		applyReload(out.reload);
		// The search box once the row is gone; the error if it stayed (the menu has closed).
		await focusAfter(out.focus);
	}

	/**
	 * POST the saved prompt as a new user-scope skill (D8 / ADR 0012) and
	 * route the user to the Skill Creator edit page so they can refine
	 * the body. Slug-collision-with-built-in is permitted and shows up as
	 * a warning on the edit page rather than blocking creation.
	 */
	async function promoteToSkill(prompt: SavedPrompt): Promise<void> {
		if (promoting !== null || !alive) return;
		promoting = prompt.id;
		promoteError = null;
		deleteError = null;
		const out = await promotePrompt(deps, prompt);
		if (!alive) return;
		promoteError = out.promoteError;
		try {
			if (out.goto) await goto(out.goto);
			else await focusAfter(out.focus);
		} catch {
			promoteError = 'The skill was created but could not be opened. Find it under Skills.';
		} finally {
			promoting = null;
		}
	}

	/** Download the prompt as a SKILL.md draft, as before. */
	function downloadAsSkillMd(prompt: SavedPrompt): void {
		const { filename, content } = skillMdDraft(prompt);
		const blob = new Blob([content], { type: 'text/markdown' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = filename;
		document.body.appendChild(a);
		a.click();
		document.body.removeChild(a);
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	/**
	 * Each row's menu; rebuilt when a promote starts or ends. While one runs its
	 * entry is disabled (it cannot fire twice) and the row itself says
	 * "Promoting…" (the menu has closed by then).
	 */
	function menuItemsFor(busy: string | null, removing: boolean): (prompt: SavedPrompt) => LqRowMenuItem[] {
		return (prompt) => [
			{ id: 'edit', label: 'Edit', disabled: removing, onSelect: () => void openEdit(prompt) },
			{
				id: 'promote',
				label: PROMOTE_LABEL,
				disabled: busy !== null || removing,
				onSelect: () => void promoteToSkill(prompt)
			},
			{ id: 'export', label: EXPORT_LABEL, onSelect: () => downloadAsSkillMd(prompt) },
			{
				id: 'delete',
				label: 'Delete',
				disabled: removing,
				destructive: true,
				confirmTitle: deleteConfirmTitle(prompt),
				confirmLabel: 'Delete',
				onSelect: () => void remove(prompt)
			}
		];
	}
	$: menuFor = menuItemsFor(promoting, deleting);

	async function clearSearch(): Promise<void> {
		query = '';
		await tick();
		focusTestId('lq-ai-saved-prompts-search');
	}

	// The header title is the Customise layout's (P2.4a): the list pages show
	// "Customise" over the tab row, as the boards draw them.
</script>

<svelte:head>
	<title>Saved prompts · LQ.AI</title>
</svelte:head>

<!-- Width and outer padding come from the Customise column (CustomisePage, P2.4a). -->
<div class="lq-prompts" data-testid="lq-ai-saved-prompts-page">
	<LqSearchRow
		label="Search saved prompts"
		bind:value={query}
		class="lq-prompts-search"
		data-testid="lq-ai-saved-prompts-search"
	>
		<button
			slot="action"
			type="button"
			class="lq-prompts-btn lq-prompts-btn-filled"
			on:click={openCreate}
			disabled={firstLoad || deleting || saving || (editing !== null && editing.id === null)}
			aria-expanded={editing !== null && editing.id === null}
			aria-controls="lq-prompts-form"
			data-testid="lq-ai-saved-prompts-new"
			><IconPlus size={14} stroke={2.2} aria-hidden="true" />New prompt</button
		>
	</LqSearchRow>

	<!-- One role="alert" at a time (SavedPromptsAlerts). -->
	<SavedPromptsAlerts
		{loadError}
		{deleteError}
		{promoteError}
		useError={$useState.error}
		useStranded={$useState.stranded?.chat ?? null}
	/>

	{#if editing}
		<section
			id="lq-prompts-form"
			class="lq-prompts-form"
			aria-label={editing.id === null ? 'New saved prompt' : 'Edit saved prompt'}
			data-testid="lq-ai-saved-prompt-editor"
		>
			<label class="lq-prompts-field">
				<LqText as="span" size="12" weight="semibold" tone="tertiary">Name</LqText>
				<input
					type="text"
					bind:this={nameInput}
					disabled={saving}
					bind:value={editing.name}
					placeholder="e.g. Executive summary"
					maxlength={200}
					data-testid="lq-ai-saved-prompt-name"
				/>
			</label>
			<label class="lq-prompts-field">
				<LqText as="span" size="12" weight="semibold" tone="tertiary">Prompt</LqText>
				<textarea
					rows="4"
					disabled={saving}
					bind:value={editing.prompt_text}
					placeholder="Prompt text…"
					data-testid="lq-ai-saved-prompt-text"
				></textarea>
			</label>
			<label class="lq-prompts-field">
				<LqText as="span" size="12" weight="semibold" tone="tertiary"
					>Tags, comma-separated (optional)</LqText
				>
				<input type="text" disabled={saving} bind:value={editing.tagsInput} data-testid="lq-ai-saved-prompt-tags" />
			</label>
			{#if saveError}
				<!-- Keep the existing page alert as the only assertive announcement. -->
				<p
					class="lq-prompts-alert"
					role={loadError || deleteError || promoteError || $useState.error ? 'status' : 'alert'}
					data-testid="lq-ai-saved-prompt-save-error"
				>
					{saveError}
				</p>
			{/if}
			<div class="lq-prompts-form-actions">
				<button
					type="button"
					class="lq-prompts-btn lq-prompts-btn-outline"
					on:click={cancelEdit}
					disabled={saving}>Cancel</button
				>
				<!-- Busy shows on the label and aria-disabled, so focus stays on the button. -->
				<button
					type="button"
					class="lq-prompts-btn lq-prompts-btn-filled"
					on:click={() => {
						if (!saving) void save();
					}}
					aria-disabled={saving}
					data-testid="lq-ai-saved-prompt-save"
				>
					{saving ? 'Saving…' : editing.id === null ? 'Create' : 'Update'}
				</button>
			</div>
		</section>
	{:else if firstLoad}
		<LqText as="p" size="14" tone="secondary">Loading…</LqText>
	{:else if !loadError || prompts.length > 0}
		<!-- A failed load shows no empty line or count: nothing is known. A failed
		     reload keeps the rows already shown. -->
		{#if prompts.length === 0}
			<LqText as="p" size="14" tone="secondary" data-testid="lq-ai-saved-prompts-empty">
				No saved prompts yet.
				<button type="button" class="lq-prompts-inline" on:click={openCreate}>Create one</button>.
			</LqText>
		{:else if visiblePrompts.length === 0}
			<LqText as="p" size="14" tone="secondary" data-testid="lq-ai-saved-prompts-empty-filtered">
				No saved prompts match.
				<button type="button" class="lq-prompts-inline" on:click={clearSearch}>Clear search</button>
			</LqText>
		{:else}
			<SavedPromptTable
				prompts={visiblePrompts}
				menuItemsFor={menuFor}
				busyId={promoting}
				useBusyId={$useState.pendingId}
				useLocked={useBusy}
				onUseInChat={(p) => void useInChat(p)}
			/>
		{/if}
		{#if prompts.length > 0 && !loadError}
			<LqListCount
				count={visiblePrompts.length}
				noun="saved prompt"
				total={filtered ? prompts.length : undefined}
			/>
		{/if}
	{/if}
</div>

<style>
	.lq-prompts {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-4);
		min-width: 0;
	}
	/* The board's 38 px pill with a 6 px icon gap and 14 px sides, as the
	   other Customise tabs' buttons; none of the three is on the spacing scale. */
	.lq-prompts-btn {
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
	.lq-prompts-btn-filled {
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		border: 1px solid var(--lq-accent);
	}
	.lq-prompts-btn-filled:hover:not(:disabled) {
		opacity: 0.9;
	}
	.lq-prompts-btn-outline {
		background: transparent;
		color: var(--lq-text);
		border: 1px solid var(--lq-border);
		font-weight: 500;
	}
	.lq-prompts-btn-outline:hover:not(:disabled) {
		background: var(--lq-inset);
	}
	.lq-prompts-btn:disabled,
	.lq-prompts-btn[aria-disabled='true'] {
		opacity: 0.55;
		cursor: not-allowed;
	}
	.lq-prompts-btn:focus-visible,
	.lq-prompts-inline:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-prompts-form {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-3);
		padding: var(--lq-space-4);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		background: var(--lq-inset);
	}
	.lq-prompts-field {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-1);
	}
	.lq-prompts-field input,
	.lq-prompts-field textarea {
		background: var(--lq-canvas);
		border: 1px solid var(--lq-border-strong);
		border-radius: var(--lq-radius-input);
		padding: var(--lq-space-2) var(--lq-space-3);
		font-size: 14px;
		color: var(--lq-text);
		font-family: inherit;
		resize: vertical;
	}
	.lq-prompts-field input:focus,
	.lq-prompts-field textarea:focus {
		outline: none;
		border-color: var(--lq-accent);
		box-shadow: 0 0 0 2px var(--lq-accent-soft);
	}
	.lq-prompts-form-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--lq-space-2);
		justify-content: flex-end;
	}
	.lq-prompts-alert {
		margin: 0;
		padding: var(--lq-space-3);
		border: 1px solid var(--lq-error-border);
		border-radius: var(--lq-radius-input);
		background: var(--lq-error-bg);
		color: var(--lq-error-text);
		font-size: 14px;
		overflow-wrap: break-word;
	}
	.lq-prompts-inline {
		all: unset;
		cursor: pointer;
		text-decoration: underline;
		color: var(--lq-text);
		border-radius: var(--lq-radius-input);
	}
	/* Phone width: the button wraps under the search box instead of squashing it. */
	@media (max-width: 640px) {
		.lq-prompts :global(.lq-prompts-search) {
			flex-wrap: wrap;
		}
		.lq-prompts :global(.lq-prompts-search .lq-search-field) {
			flex: 1 1 100%;
		}
	}
</style>

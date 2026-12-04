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
	 * "Use in chat" navigates to /lq-ai/chats with the prompt body stashed
	 * in sessionStorage (`lq-ai:composer-prefill`); ChatPanel reads + clears
	 * that key on mount and pre-populates the composer. sessionStorage —
	 * not a URL query param — keeps prompt content out of referrers, server
	 * logs, and browser history (matters for legal-sensitive text).
	 */
	import { onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { IconPlus } from '@tabler/icons-svelte';

	import { savedPromptsApi, userSkillsApi } from '$lib/lq-ai/api';
	import type { SavedPrompt } from '$lib/lq-ai/types';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import LqSearchRow from '$lib/lq-ai/components/shared/LqSearchRow.svelte';
	import LqListCount from '$lib/lq-ai/components/shared/LqListCount.svelte';
	import type { LqRowMenuItem } from '$lib/lq-ai/components/shared/types';
	import SavedPromptTable from '$lib/lq-ai/components/SavedPromptTable.svelte';
	import {
		deleteConfirmTitle,
		filterSavedPrompts,
		parseTags,
		promoteBody,
		promoteErrorMessage,
		saveInputError,
		skillMdDraft
	} from '$lib/lq-ai/savedPrompts/savedPromptsList';

	function useInChat(text: string): void {
		if (typeof window !== 'undefined' && window.sessionStorage) {
			window.sessionStorage.setItem('lq-ai:composer-prefill', text);
		}
		void goto('/lq-ai/chats');
	}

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
	let saveError: string | null = null;
	let nameInput: HTMLInputElement | null = null;

	let promoting: string | null = null;
	let promoteError: string | null = null;
	let deleteError: string | null = null;

	async function refresh(): Promise<void> {
		loadError = null;
		try {
			prompts = await savedPromptsApi.listSavedPrompts();
		} catch (e) {
			console.error('lq-ai: saved-prompts list failed', e);
			loadError = e instanceof Error ? e.message : 'Failed to load saved prompts';
		} finally {
			firstLoad = false;
		}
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
		editing = { id: null, name: '', prompt_text: '', tagsInput: '' };
		saveError = null;
		formOpener = { kind: 'new' };
		await tick();
		nameInput?.focus();
	}

	async function openEdit(prompt: SavedPrompt): Promise<void> {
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
		if (!editing) return;
		const name = editing.name.trim();
		const prompt_text = editing.prompt_text;
		const invalid = saveInputError(name, prompt_text);
		if (invalid) {
			saveError = invalid;
			return;
		}
		const tags = parseTags(editing.tagsInput);
		saving = true;
		saveError = null;
		try {
			if (editing.id === null) {
				await savedPromptsApi.createSavedPrompt({ name, prompt_text, tags });
			} else {
				await savedPromptsApi.updateSavedPrompt(editing.id, { name, prompt_text, tags });
			}
			await refresh();
			editing = null;
			void returnFocusFromForm();
		} catch (e) {
			console.error('lq-ai: saved-prompt save failed', e);
			saveError = e instanceof Error ? e.message : 'Failed to save prompt';
		} finally {
			saving = false;
		}
	}

	async function remove(prompt: SavedPrompt): Promise<void> {
		// A new action replaces the last one's error, so only the current one shows.
		deleteError = null;
		promoteError = null;
		try {
			await savedPromptsApi.deleteSavedPrompt(prompt.id);
			await refresh();
			// The row is gone: focus moves to the search box.
			await tick();
			focusTestId('lq-ai-saved-prompts-search');
		} catch (e) {
			console.error('lq-ai: saved-prompt delete failed', e);
			deleteError = e instanceof Error ? e.message : 'Failed to delete prompt';
			// The menu has closed: bring the error into view, where focus is.
			await tick();
			focusTestId('lq-ai-saved-prompts-delete-error');
		}
	}

	/**
	 * POST the saved prompt as a new user-scope skill (D8 / ADR 0012) and
	 * route the user to the Skill Creator edit page so they can refine
	 * the body. Slug-collision-with-built-in is permitted and shows up as
	 * a warning on the edit page rather than blocking creation.
	 */
	async function promoteToSkill(prompt: SavedPrompt): Promise<void> {
		const body = promoteBody(prompt);
		promoting = prompt.id;
		promoteError = null;
		deleteError = null;
		try {
			const created = await userSkillsApi.createUserSkill(body);
			goto(`/lq-ai/skills/${created.id}/edit?created=1`);
		} catch (e) {
			console.error('lq-ai: promote-to-skill failed', e);
			promoteError = promoteErrorMessage(e, body.slug);
		} finally {
			promoting = null;
		}
		if (promoteError) {
			// The menu has closed: bring the error into view, where focus is.
			await tick();
			focusTestId('lq-ai-saved-prompt-promote-error');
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

	/** Each row's menu; rebuilt when a promote starts or ends, so it shows "Promoting…". */
	function menuItemsFor(busy: string | null): (prompt: SavedPrompt) => LqRowMenuItem[] {
		return (prompt) => [
			{ id: 'edit', label: 'Edit', onSelect: () => void openEdit(prompt) },
			{
				id: 'promote',
				label: busy === prompt.id ? 'Promoting…' : 'Promote to skill',
				disabled: busy === prompt.id,
				onSelect: () => void promoteToSkill(prompt)
			},
			{ id: 'export', label: 'Export', onSelect: () => downloadAsSkillMd(prompt) },
			{
				id: 'delete',
				label: 'Delete',
				destructive: true,
				confirmTitle: deleteConfirmTitle(prompt),
				confirmLabel: 'Delete',
				onSelect: () => void remove(prompt)
			}
		];
	}
	$: menuFor = menuItemsFor(promoting);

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
			disabled={editing !== null && editing.id === null}
			aria-expanded={editing !== null && editing.id === null}
			aria-controls="lq-prompts-form"
			data-testid="lq-ai-saved-prompts-new"
			><IconPlus size={14} stroke={2.2} aria-hidden="true" />New prompt</button
		>
	</LqSearchRow>

	{#if loadError}
		<p class="lq-prompts-alert" role="alert" data-testid="lq-ai-saved-prompts-error">
			Couldn't load saved prompts: {loadError}
		</p>
	{/if}
	{#if promoteError}
		<p
			class="lq-prompts-alert"
			role="alert"
			tabindex="-1"
			data-testid="lq-ai-saved-prompt-promote-error"
		>
			{promoteError}
		</p>
	{/if}
	{#if deleteError}
		<p
			class="lq-prompts-alert"
			role="alert"
			tabindex="-1"
			data-testid="lq-ai-saved-prompts-delete-error"
		>
			Couldn't delete the prompt: {deleteError}
		</p>
	{/if}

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
					bind:value={editing.prompt_text}
					placeholder="Prompt text…"
					data-testid="lq-ai-saved-prompt-text"
				></textarea>
			</label>
			<label class="lq-prompts-field">
				<LqText as="span" size="12" weight="semibold" tone="tertiary"
					>Tags, comma-separated (optional)</LqText
				>
				<input type="text" bind:value={editing.tagsInput} data-testid="lq-ai-saved-prompt-tags" />
			</label>
			{#if saveError}
				<p class="lq-prompts-alert" role="alert" data-testid="lq-ai-saved-prompt-save-error">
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
				onUseInChat={(p) => useInChat(p.prompt_text)}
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

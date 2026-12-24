<script lang="ts">
	/**
	 * The Saved prompts list's table (board #21; C29, C45; interface-redesign
	 * P2.6): each row is the prompt's name with its tags beside it and the
	 * first line of its text under it, then "Use in chat" and a ⋯ menu (Edit,
	 * Promote to skill, Export, Delete). The page owns every action: the menu
	 * items arrive with their handlers, so Delete keeps its confirmation (in
	 * the menu, with the old dialog's words) and its server call.
	 */
	import type { SavedPrompt } from '$lib/lq-ai/types';
	import LqTable from '$lib/lq-ai/components/shared/LqTable';
	import LqPill from '$lib/lq-ai/components/shared/LqPill.svelte';
	import LqRowMenu from '$lib/lq-ai/components/shared/LqRowMenu.svelte';
	import type { LqRowMenuItem } from '$lib/lq-ai/components/shared/types';
	import { promptById } from '$lib/lq-ai/savedPrompts/savedPromptsFlow';
	import { PROMOTE_BUSY_LABEL } from '$lib/lq-ai/savedPrompts/savedPromptsList';

	export let prompts: SavedPrompt[];
	export let menuItemsFor: (prompt: SavedPrompt) => LqRowMenuItem[];
	export let onUseInChat: (prompt: SavedPrompt) => void;
	export let onAfterConfirm: ((prompt: SavedPrompt) => void) | undefined = undefined;
	/** The label of each row's insert button: "Use in chat" on this page. */
	export let insertLabel = 'Use in chat';
	/** The prompt being promoted to a skill, whose row says "Promoting…". */
	export let busyId: string | null = null;
	/** The prompt whose "Use in chat" is creating its chat, whose row says so. */
	export let useBusyId: string | null = null;
	/** A "Use in chat" start is running: every such button is unavailable until it ends. */
	export let useLocked = false;

	/** Each button names its own row's prompt (`data-insert-id`); act on that one. */
	function useFrom(event: MouseEvent): void {
		const id = (event.currentTarget as HTMLElement).dataset.insertId;
		const prompt = promptById(prompts, id);
		if (prompt) onUseInChat(prompt);
	}
</script>

<!-- At 375 px the frame is about 293 px wide: the table fits it (minWidth 280px) with the
     actions stacked, so nothing scrolls sideways and the name keeps about 157 px. -->
<LqTable
	caption="Saved prompts"
	size="sm"
	minWidth="280px"
	class="lq-spt-frame"
	data-testid="lq-ai-saved-prompts-table"
>
	<LqTable.Head hidden>
		<LqTable.Row>
			<LqTable.Th>Saved prompt</LqTable.Th>
			<LqTable.Th width="180px" align="end">Actions</LqTable.Th>
		</LqTable.Row>
	</LqTable.Head>
	<LqTable.Body>
		{#each prompts as prompt (prompt.id)}
			<!-- The row keeps the old list item's test id (lq-ai-saved-prompt-<id>); nothing
			     inside it that holds the name may start with that prefix (wave-m1 finds the
			     row by its name, then its insert button). -->
			<LqTable.Row data-testid={`lq-ai-saved-prompt-${prompt.id}`} data-prompt-id={prompt.id}>
				<LqTable.Th scope="row" class="lq-spt-name-cell">
					<span class="lq-spt-head">
						<span class="lq-spt-name">{prompt.name}</span>
						{#each prompt.tags as tag, i (`${i}:${tag}`)}
							<LqPill text={tag} />
						{/each}
					</span>
					<span class="lq-spt-preview">{prompt.prompt_text}</span>
					{#if useBusyId === prompt.id}
						<span class="lq-spt-busy" role="status" data-testid="lq-ai-saved-prompt-opening"
							>Opening a new chat…</span
						>
					{/if}
					{#if busyId === prompt.id}
						<!-- The promote entry's busy state, where the user can see it (the menu has closed). -->
						<span class="lq-spt-busy" role="status" data-testid="lq-ai-saved-prompt-busy"
							>{PROMOTE_BUSY_LABEL}</span
						>
					{/if}
				</LqTable.Th>
				<LqTable.Td align="end">
					<span class="lq-spt-actions">
						<button
							type="button"
							class="lq-spt-use"
							aria-label={`${insertLabel}: ${prompt.name}`}
							aria-disabled={useLocked}
							aria-busy={useBusyId === prompt.id}
							data-insert-id={prompt.id}
							on:click={useFrom}
							data-testid={`lq-ai-saved-prompt-insert-${prompt.id}`}>{insertLabel}</button
						>
						<LqRowMenu
							rowId={prompt.id}
							subject={prompt.name}
							items={menuItemsFor(prompt)}
							onAfterConfirm={() => onAfterConfirm?.(prompt)}
							data-prompt-menu={prompt.id}
							data-testid="lq-ai-saved-prompts-row-menu"
						/>
					</span>
				</LqTable.Td>
			</LqTable.Row>
		{/each}
	</LqTable.Body>
</LqTable>

<style>
	/* Break between words; a word longer than the column breaks rather than
	   push the actions off a phone screen. */
	:global(.lq-spt-name-cell) {
		overflow-wrap: break-word;
		min-width: 0;
	}
	.lq-spt-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--lq-space-1) var(--lq-space-2);
	}
	.lq-spt-name {
		font-size: 14px;
		font-weight: 600;
		color: var(--lq-text);
		min-width: 0;
	}
	/* The start of the prompt (two lines, as the old panel), so a row says what it
	   inserts; Edit shows it all. */
	.lq-spt-preview {
		display: -webkit-box;
		margin-top: var(--lq-space-1);
		font-size: 13px;
		font-weight: 400;
		color: var(--lq-text-secondary);
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		overflow-wrap: anywhere;
	}
	.lq-spt-busy {
		display: block;
		margin-top: var(--lq-space-1);
		font-size: 12.5px;
		font-weight: 400;
		color: var(--lq-text-tertiary);
	}
	.lq-spt-actions {
		display: inline-flex;
		align-items: center;
		justify-content: flex-end;
		gap: var(--lq-space-1);
	}
	/* The board's 30 px outlined pill (height and font size not on the scale). */
	.lq-spt-use {
		height: 30px;
		box-sizing: border-box;
		padding: 0 var(--lq-space-3);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		background: transparent;
		color: var(--lq-text);
		font: inherit;
		font-size: 13px;
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
	}
	/* Busy while a chat is being created: still focusable (focus is not dropped), not pressable. */
	.lq-spt-use[aria-disabled='true'] {
		opacity: 0.55;
		cursor: progress;
	}
	.lq-spt-use:hover {
		background: var(--lq-inset);
	}
	.lq-spt-use:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	/* Phone width: "Use in chat" over the ⋯ menu, so the actions column needs
	   only the button's width (96 px + the cell's 20 px sides = 136 px, raw:
	   it overrides the header's inline 180 px) and the name keeps the rest. */
	@media (max-width: 640px) {
		:global(.lq-spt-frame th:last-child) {
			width: 136px !important;
		}
		.lq-spt-actions {
			flex-direction: column;
			align-items: flex-end;
		}
	}
</style>

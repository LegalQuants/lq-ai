<script lang="ts">
	/**
	 * MessageBox — the one rounded message box (interface redesign P2.1a; C12, C13; boards #05,
	 * #03, #07, #08; ADR 0045 §1: `--lq-raised`, the 24 px composer radius, a soft shadow in light
	 * and none in dark).
	 *
	 * A shell, not a chat: the page that holds it keeps every piece of state (the draft, what may
	 * be sent, what the + menu holds) and decides it with `../chat/messageBox.ts`. The box draws:
	 *
	 *   the textarea (grows with its text up to `maxHeight`, then scrolls)
	 *   a row: the + button and its menu, the chip, then [slot "tools"], [slot "model"], and
	 *   the round send arrow, or the round Stop while an answer streams.
	 *
	 * Slots: `popover` sits just above the textarea (the slash popover); `tools` holds controls
	 * that have no board but stay in the box (Attach knowledge base, Enhance, receipts); `model`
	 * holds the model button (`ModelPicker`).
	 *
	 * The send, stop and textarea test ids are the composer's old ones, so the box keeps them
	 * wherever it is used: one box per page.
	 */
	import { onDestroy, onMount, tick } from 'svelte';
	import { DropdownMenu } from 'bits-ui';
	import { IconArrowUp, IconPlayerStopFilled, IconPlus } from '@tabler/icons-svelte';
	import {
		fitTextareaHeight,
		sendButtonLabel,
		type AddMenuEntry,
		type AddMenuId
	} from '../chat/messageBox';

	/** The draft. Bindable. */
	export let value = '';
	export let placeholder = '';
	/** The textarea's accessible name (the boards' hidden label). */
	export let label = 'Message';
	/** Rows shown when empty: 1 in a chat (#05), 2 on Home (#03). */
	export let minRows = 1;
	/** Past this height (px) the text scrolls inside the box. */
	export let maxHeight = 240;

	/** The + menu's entries; none hides the button. */
	export let addEntries: AddMenuEntry[] = [];
	/** The + button's accessible name. */
	export let addLabel = 'Add files, skills or a saved prompt';
	/**
	 * Called when an entry is chosen. Return true when the page moves focus itself (to the list
	 * or panel the entry opened): the menu then does not put focus back on the + button.
	 */
	export let onAdd: (id: AddMenuId) => boolean | void = () => undefined;

	/** The chip after the + button ("2 skills from the matter"), or null for none. */
	export let chip: string | null = null;
	export let chipTitle: string | null = null;
	/** When given, the chip is a button that does this (the chat opens the skill list). */
	export let onChip: (() => void) | null = null;
	/** The chip button's accessible name; it should include the chip's count. */
	export let chipLabel: string | null = null;

	/** An answer is streaming: Stop replaces Send. */
	export let streaming = false;
	export let onStop: () => void = () => undefined;
	export let sendDisabled = false;
	/** A request is being sent (the button says so to a screen reader). */
	export let sending = false;
	export let sendTitle: string | undefined = undefined;
	/**
	 * The send button's name when it does not send a message itself (the matter page's box opens
	 * a new chat with the text, unsent). Defaults to Send.
	 */
	export let sendLabel: string | undefined = undefined;
	/**
	 * The text cannot be changed but keeps focus (not `disabled`), and is marked busy: a box
	 * that opens a new chat holds its text still while the chat is created.
	 */
	export let readonly = false;
	/** Marks Send as starting a governed run (ADR 0038 D1); kept for the composer's tests. */
	export let runMode = false;
	export let onSend: () => void = () => undefined;

	let textarea: HTMLTextAreaElement | null = null;
	// 16 px text at a 1.5 line height (ADR 0045 §4: text in the message box).
	const LINE = 24;

	/** Puts the caret in the box. */
	export function focus(): void {
		textarea?.focus();
	}

	function fit(): void {
		if (!textarea) return;
		textarea.style.height = 'auto';
		textarea.style.height = `${fitTextareaHeight(textarea.scrollHeight, minRows * LINE, maxHeight)}px`;
	}

	// Refit whenever the draft changes, typed or set by the page (a saved prompt, Enhance, a
	// prefill). Wrapped so the statement depends on `value` and `minRows` only.
	async function refit(_value: string, _rows: number): Promise<void> {
		await tick();
		fit();
	}
	$: void refit(value, minRows);

	// The box's width changes the wrapping of what is typed, so refit when it changes too
	// (a sidebar opening, a phone turned), not only when the text changes.
	let resizeObserver: ResizeObserver | null = null;
	let lastWidth = 0;
	onMount(() => {
		if (typeof ResizeObserver === 'undefined' || !textarea) return;
		resizeObserver = new ResizeObserver((entries) => {
			const width = entries[0]?.contentRect.width ?? 0;
			if (width === lastWidth) return;
			lastWidth = width;
			fit();
		});
		resizeObserver.observe(textarea);
	});
	onDestroy(() => resizeObserver?.disconnect());

	let menuOpen = false;
	// Set when the chosen entry's page moved focus, so the closing menu leaves it there.
	let focusHandedOff = false;

	function choose(id: AddMenuId): void {
		focusHandedOff = onAdd(id) === true;
	}

	function onCloseAutoFocus(e: Event): void {
		if (!focusHandedOff) return;
		focusHandedOff = false;
		e.preventDefault();
	}
</script>

<div class="lq-message-box" data-testid="lq-ai-message-box">
	{#if $$slots.popover}
		<div class="lq-message-box-popover">
			<slot name="popover" />
		</div>
	{/if}
	<div class="lq-message-box-input-wrap">
		<textarea
			bind:this={textarea}
			bind:value
			class="lq-message-box-input"
			rows={minRows}
			{placeholder}
			aria-label={label}
			{readonly}
			aria-busy={readonly ? 'true' : undefined}
			data-testid="lq-ai-composer-input"
			style:min-height="{minRows * LINE}px"
			style:max-height="{maxHeight}px"
			on:keydown
			on:input
		></textarea>
	</div>

	<div class="lq-message-box-row">
		<div class="lq-message-box-lead">
			{#if addEntries.length > 0}
				<DropdownMenu.Root bind:open={menuOpen}>
					<DropdownMenu.Trigger
						class="lq-message-box-add"
						aria-label={addLabel}
						title={addLabel}
						data-testid="lq-ai-composer-add"
					>
						<IconPlus size={16} stroke={2} aria-hidden="true" />
					</DropdownMenu.Trigger>
					<DropdownMenu.Portal>
						<DropdownMenu.Content
							class="lq-message-box-menu"
							align="start"
							side="top"
							sideOffset={6}
							data-testid="lq-ai-composer-add-menu"
							{onCloseAutoFocus}
						>
							{#each addEntries as entry (entry.id)}
								<DropdownMenu.Item
									class="lq-message-box-menu-item"
									disabled={entry.disabled}
									title={entry.reason ?? undefined}
									textValue={entry.label}
									data-testid="lq-ai-composer-add-{entry.id}"
									onSelect={() => choose(entry.id)}
								>
									<span class="lq-message-box-menu-label">{entry.label}</span>
									{#if entry.reason}
										<!-- Why it cannot be used, in view, not only in the title. -->
										<span class="lq-message-box-menu-detail">{entry.reason}</span>
									{/if}
								</DropdownMenu.Item>
							{/each}
						</DropdownMenu.Content>
					</DropdownMenu.Portal>
				</DropdownMenu.Root>
			{/if}
			{#if chip && onChip}
				<button
					type="button"
					class="lq-message-box-chip lq-message-box-chip-button"
					title={chipTitle ?? undefined}
					aria-label={chipLabel ?? chip}
					on:click={onChip}
					data-testid="lq-ai-composer-chip"
					><span class="lq-message-box-chip-text">{chip}</span></button
				>
			{:else if chip}
				<span
					class="lq-message-box-chip"
					title={chipTitle ?? undefined}
					data-testid="lq-ai-composer-chip"
					><span class="lq-message-box-chip-text">{chip}</span></span
				>
			{/if}
		</div>

		<div class="lq-message-box-trail">
			<slot name="tools" />
			<!-- The model button and Send stay together when the row wraps. -->
			<div class="lq-message-box-act">
			<slot name="model" />
			{#if streaming}
				<button
					type="button"
					class="lq-message-box-round lq-message-box-stop"
					aria-label="Stop"
					title="Stop"
					on:click={onStop}
					data-testid="lq-ai-abort-btn"
				>
					<IconPlayerStopFilled size={14} aria-hidden="true" />
				</button>
			{:else}
				<button
					type="button"
					class="lq-message-box-round lq-message-box-send"
					class:lq-message-box-sending={sending}
					aria-label={sendButtonLabel(sending, sendLabel)}
					aria-busy={sending ? 'true' : undefined}
					title={sendTitle ?? sendButtonLabel(sending, sendLabel)}
					disabled={sendDisabled}
					on:click={onSend}
					data-testid="lq-ai-send-btn"
					data-run-mode={runMode ? 'true' : undefined}
				>
					{#if sending}
						<span class="lq-message-box-spinner" aria-hidden="true"></span>
					{:else}
						<IconArrowUp size={16} stroke={2.2} aria-hidden="true" />
					{/if}
				</button>
			{/if}
			</div>
		</div>
	</div>
</div>

<style>
	.lq-message-box {
		/* Anchor for the slash popover, which opens above the box's top edge. */
		position: relative;
		box-sizing: border-box;
		width: 100%;
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-2);
		padding: 14px 12px 10px 18px;
		background: var(--lq-raised);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-composer);
		/* Light only: the shadow ink is transparent in dark (ADR 0045 §1). No overflow
		   clipping: the model list and the slash popover open out of the box. */
		box-shadow:
			0 1px 2px color-mix(in srgb, var(--lq-shadow-ink) 4%, transparent),
			0 6px 20px color-mix(in srgb, var(--lq-shadow-ink) 6%, transparent);
	}
	/* Typing in the box marks the whole box, as the old textarea's edge did. */
	.lq-message-box:has(.lq-message-box-input:focus-visible) {
		border-color: var(--lq-accent);
	}

	.lq-message-box-input-wrap {
		min-width: 0;
	}
	.lq-message-box-input {
		display: block;
		box-sizing: border-box;
		width: 100%;
		border: 0;
		outline: none;
		resize: none;
		background: transparent;
		color: var(--lq-text);
		font: inherit;
		font-size: 16px;
		line-height: 1.5;
		padding: 0;
		overflow-y: auto;
	}
	.lq-message-box-input::placeholder {
		color: var(--lq-text-tertiary);
	}
	.lq-message-box-popover {
		position: absolute;
		bottom: calc(100% + 4px);
		left: 0;
		z-index: 50;
	}

	.lq-message-box-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 6px;
		min-width: 0;
	}
	.lq-message-box-lead,
	.lq-message-box-trail {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}
	/* At phone width the tools, the model button and Send wrap rather than overlap. */
	.lq-message-box-trail {
		margin-left: auto;
		flex-wrap: wrap;
		justify-content: flex-end;
	}
	.lq-message-box-act {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		max-width: 100%;
	}

	/* The + button: a 34 px outline circle (DESIGN.md "button-outline"). */
	:global(.lq-message-box-add) {
		all: unset;
		box-sizing: border-box;
		width: 34px;
		height: 34px;
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		color: var(--lq-text);
		cursor: pointer;
	}
	:global(.lq-message-box-add:hover),
	:global(.lq-message-box-add[data-state='open']) {
		background: var(--lq-surface-hover);
	}
	:global(.lq-message-box-add:focus-visible) {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}

	:global(.lq-message-box-menu) {
		z-index: 60;
		min-width: 200px;
		padding: 4px;
		background: var(--lq-raised);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-input);
		box-shadow:
			0 10px 15px -3px color-mix(in srgb, var(--lq-shadow-ink) 10%, transparent),
			0 4px 6px -4px color-mix(in srgb, var(--lq-shadow-ink) 10%, transparent),
			0 0 0 1px var(--lq-raised-edge);
	}
	:global(.lq-message-box-menu-item) {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		justify-content: center;
		min-height: 32px;
		padding: 4px 10px;
		border-radius: var(--lq-radius-pill);
		font-size: 13px;
		color: var(--lq-text);
		cursor: pointer;
		outline: none;
		user-select: none;
	}
	:global(.lq-message-box-menu-item[data-highlighted]) {
		background: var(--lq-surface-hover);
	}
	:global(.lq-message-box-menu-item[data-disabled]) {
		color: var(--lq-text-tertiary);
		cursor: not-allowed;
	}
	:global(.lq-message-box-menu-detail) {
		max-width: 16rem;
		font-size: 12px;
		line-height: 1.35;
		color: var(--lq-text-secondary);
	}

	/* What the matter brings (#05: "2 skills from the matter"). */
	.lq-message-box-chip {
		display: inline-flex;
		align-items: center;
		height: 30px;
		min-width: 0;
		padding: 0 12px;
		border-radius: var(--lq-radius-pill);
		background: var(--lq-surface-muted);
		color: var(--lq-text-secondary);
		font-size: 12.5px;
		overflow: hidden;
	}
	/* The chip is inline-flex, so the text sits in a block of its own to be cut short. */
	.lq-message-box-chip-text {
		display: block;
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.lq-message-box-chip-button {
		border: 0;
		font: inherit;
		font-size: 12.5px;
		cursor: pointer;
	}
	.lq-message-box-chip-button:hover {
		color: var(--lq-text);
	}
	.lq-message-box-chip-button:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}

	/* Send and Stop: 34 px circles. */
	.lq-message-box-round {
		box-sizing: border-box;
		width: 34px;
		height: 34px;
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0;
		border: 0;
		border-radius: var(--lq-radius-pill);
		cursor: pointer;
	}
	.lq-message-box-round:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-message-box-send {
		background: var(--lq-accent);
		color: var(--lq-on-accent);
	}
	.lq-message-box-send:disabled {
		cursor: not-allowed;
		opacity: 0.4;
	}
	/* Sending: a spinner in place of the arrow, at full strength so it reads as busy, not off. */
	.lq-message-box-send.lq-message-box-sending {
		opacity: 1;
		cursor: progress;
	}
	.lq-message-box-spinner {
		box-sizing: border-box;
		width: 14px;
		height: 14px;
		border: 2px solid color-mix(in srgb, var(--lq-on-accent) 35%, transparent);
		border-top-color: var(--lq-on-accent);
		border-radius: var(--lq-radius-pill);
		animation: lq-message-box-spin 0.7s linear infinite;
	}
	@keyframes lq-message-box-spin {
		to {
			transform: rotate(360deg);
		}
	}
	.lq-message-box-stop {
		background: var(--lq-error);
		color: var(--lq-on-accent);
	}

	/* Icon controls a page puts in the "tools" slot (no board draws them; they stay in the box). */
	:global(.lq-message-box-tool) {
		box-sizing: border-box;
		width: 34px;
		height: 34px;
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0;
		border: 0;
		border-radius: var(--lq-radius-pill);
		background: transparent;
		color: var(--lq-text-secondary);
		cursor: pointer;
	}
	:global(.lq-message-box-tool:hover:not(:disabled)) {
		background: var(--lq-surface-hover);
		color: var(--lq-text);
	}
	:global(.lq-message-box-tool:disabled) {
		cursor: not-allowed;
		opacity: 0.4;
	}
	:global(.lq-message-box-tool:focus-visible) {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	/* The smallest phones (320 px): a tighter inset gives the text the width instead. */
	@media (max-width: 360px) {
		.lq-message-box {
			padding: var(--lq-space-3) var(--lq-space-2) var(--lq-space-2) var(--lq-space-3);
		}
	}
</style>

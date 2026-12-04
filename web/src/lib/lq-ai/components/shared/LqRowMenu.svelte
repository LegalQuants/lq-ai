<script lang="ts">
	/**
	 * LqRowMenu — the "⋯" menu of a list row or a selected item (C29). Styled
	 * wrapper around bits-ui's headless DropdownMenu, as LqSwitch wraps its
	 * Switch: bits-ui gives the menu-button behaviour (`aria-haspopup="menu"`,
	 * `aria-expanded`, Enter, Space or Down to open, the arrow keys, Home, End
	 * and typing to move, Escape or Tab to close, focus back on the button).
	 *
	 * What this component adds is the confirm rule: an entry marked
	 * `destructive` (Delete, Archive) never fires when chosen. The menu swaps
	 * to a confirmation step, a group named by the question ("Delete “NDA
	 * Review”?") holding the confirming entry and "Cancel", and focus moves to
	 * "Cancel". Only the confirming entry calls the entry's `onSelect`.
	 * A confirm within LQ_ROW_MENU_CONFIRM_DELAY (400 ms) of arming is ignored,
	 * so a double-click on "Archive" cannot arm and confirm in one gesture.
	 * Cancel, Escape, a click outside or Tab away close the menu and disarm it.
	 * The decisions live in `rowMenuStep` (./listPattern.ts).
	 *
	 *   <LqRowMenu
	 *     subject="NDA Review"
	 *     items={[
	 *       { id: 'fork', label: 'Fork as my own', onSelect: fork },
	 *       { id: 'archive', label: 'Archive', destructive: true, onSelect: archive }
	 *     ]}
	 *   />
	 *
	 * `subject` names the row: the button is "More actions for NDA Review"
	 * unless `aria-label` is given, and the question names it too.
	 * Attributes such as `data-testid` go to the button.
	 */
	import { tick } from 'svelte';
	import { DropdownMenu } from 'bits-ui';
	import { IconDots } from '@tabler/icons-svelte';
	import {
		LQ_ROW_MENU_IDLE,
		rowMenuConfirmTitle,
		rowMenuStep,
		rowMenuTriggerLabel,
		type LqRowMenuEvent,
		type LqRowMenuState
	} from './listPattern';
	import type { LqRowMenuItem, LqVariant } from './types';

	export let items: LqRowMenuItem[];
	export let subject = '';
	/** `ghost` (no border, in a row) or `outline` (beside a button, as on #09). */
	export let variant: Extract<LqVariant, 'ghost' | 'outline'> = 'ghost';
	/** Whether the menu is open. Bindable; normally left to the component. */
	export let open = false;
	/** The id of the destructive entry awaiting confirmation, or null.
	 *  Bindable; normally left to the component. */
	export let confirmId: string | null = null;
	/** Render the open menu in <body> (default) so a scrolling ancestor cannot
	 *  clip it; false renders it in place. */
	export let portal = true;
	let klass = '';
	export { klass as class };

	let cancelEl: HTMLElement | null = null;
	// Names the confirmation group by its question. bits-ui links the two
	// itself once mounted; stating it keeps the link in a server render too.
	const questionId = `lq-row-menu-question-${Math.random().toString(36).slice(2, 10)}`;

	// When the entry was armed. A confirmId set from outside counts as armed
	// long ago, so its confirm is not held back.
	let armedAt = Number.NEGATIVE_INFINITY;

	$: state = (
		confirmId ? { view: 'confirm', itemId: confirmId, armedAt } : LQ_ROW_MENU_IDLE
	) as LqRowMenuState;
	$: armed = confirmId ? (items.find((item) => item.id === confirmId) ?? null) : null;
	$: triggerLabel = ($$restProps['aria-label'] as string | undefined) ?? rowMenuTriggerLabel(subject);

	async function dispatch(event: LqRowMenuEvent): Promise<void> {
		const step = rowMenuStep(state, event, items);
		armedAt = step.state.view === 'confirm' ? step.state.armedAt : Number.NEGATIVE_INFINITY;
		confirmId = step.state.view === 'confirm' ? step.state.itemId : null;
		if (step.close) open = false;
		step.fire?.onSelect();
		if (step.state.view === 'confirm') {
			// The chosen entry has just unmounted; put focus on the safe choice.
			await tick();
			cancelEl?.focus();
		}
	}

	function handleOpenChange(next: boolean): void {
		if (!next && confirmId) void dispatch({ type: 'close' });
	}
</script>

<DropdownMenu.Root bind:open onOpenChange={handleOpenChange}>
	<DropdownMenu.Trigger
		{...$$restProps}
		class="lq-row-menu-trigger lq-row-menu-trigger-{variant} {klass}"
		aria-label={triggerLabel}
	>
		<IconDots size={16} stroke={1.75} aria-hidden="true" />
	</DropdownMenu.Trigger>
	<DropdownMenu.Portal disabled={!portal}>
		<DropdownMenu.Content class="lq-row-menu" align="end" sideOffset={4}>
			{#if armed}
				<DropdownMenu.Group class="lq-row-menu-confirm" aria-labelledby={questionId}>
					<DropdownMenu.GroupHeading class="lq-row-menu-question" id={questionId}>
						{rowMenuConfirmTitle(armed, subject)}
					</DropdownMenu.GroupHeading>
					<DropdownMenu.Item
						class="lq-row-menu-item lq-row-menu-item-danger"
						data-lq-confirm=""
						closeOnSelect={false}
						onSelect={() => dispatch({ type: 'confirm', at: performance.now() })}
					>
						{armed.confirmLabel ?? armed.label}
					</DropdownMenu.Item>
					<DropdownMenu.Item
						class="lq-row-menu-item"
						data-lq-cancel=""
						bind:ref={cancelEl}
						onSelect={() => dispatch({ type: 'cancel' })}
					>
						Cancel
					</DropdownMenu.Item>
				</DropdownMenu.Group>
			{:else}
				{#each items as item (item.id)}
					<DropdownMenu.Item
						class="lq-row-menu-item"
						data-lq-destructive={item.destructive ? '' : undefined}
						disabled={item.disabled}
						closeOnSelect={!item.destructive}
						textValue={item.label}
						onSelect={() => dispatch({ type: 'select', item, at: performance.now() })}
					>
						{item.label}
					</DropdownMenu.Item>
				{/each}
			{/if}
		</DropdownMenu.Content>
	</DropdownMenu.Portal>
</DropdownMenu.Root>

<style>
	:global(.lq-row-menu-trigger) {
		all: unset;
		box-sizing: border-box;
		width: 32px;
		height: 32px;
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--lq-radius-pill, 999px);
		color: var(--lq-text-secondary, #4f5158);
		cursor: pointer;
	}
	:global(.lq-row-menu-trigger-outline) {
		width: 34px;
		height: 34px;
		border: 1px solid var(--lq-border, #e4e4e7);
	}
	:global(.lq-row-menu-trigger:hover),
	:global(.lq-row-menu-trigger[data-state='open']) {
		/* Theme-dependent (a darkening in light, a lightening in dark): no fixed fallback. */
		background: var(--lq-surface-hover);
		color: var(--lq-text, #111114);
	}
	:global(.lq-row-menu-trigger:focus-visible) {
		outline: 2px solid var(--lq-accent, #111114);
		outline-offset: 2px;
	}

	/* Portaled to <body>, outside .lq-shell: sets its own type. No shadow in
	   dark (the ink token is transparent there); the border marks the edge. */
	:global(.lq-row-menu) {
		z-index: 50;
		box-sizing: border-box;
		min-width: 180px;
		max-width: 320px;
		padding: var(--lq-space-1, 4px);
		border: 1px solid var(--lq-border, #e4e4e7);
		border-radius: var(--lq-radius-input, 12px);
		background: var(--lq-raised, #ffffff);
		color: var(--lq-text, #111114);
		font-family: var(--lq-font-sans, inherit);
		font-size: 13.5px;
		box-shadow: 0 4px 6px color-mix(in srgb, var(--lq-shadow-ink, #000000) 8%, transparent),
			0 2px 4px color-mix(in srgb, var(--lq-shadow-ink, #000000) 6%, transparent);
		outline: none;
	}
	:global(.lq-row-menu-item) {
		display: flex;
		align-items: center;
		padding: 7px 10px;
		border-radius: var(--lq-radius-tile, 10px);
		cursor: pointer;
		outline: none;
	}
	/* Focus in the menu is the highlighted entry; the ring keeps it visible in
	   dark, where the fill alone is faint. */
	:global(.lq-row-menu-item[data-highlighted]) {
		background: var(--lq-selected, #e9e9ec);
		outline: 1px solid var(--lq-border-strong, #80828a);
		outline-offset: -1px;
	}
	:global(.lq-row-menu-item[data-disabled]) {
		cursor: not-allowed;
		opacity: 0.5;
	}
	/* Red marks destructive confirmations and nothing else (ADR 0045 §1): the
	   confirming entry is red, the Delete or Archive entry in the list is not
	   (C29: no visible red buttons). */
	:global(.lq-row-menu-item-danger) {
		color: var(--lq-danger, #b42318);
	}
	:global(.lq-row-menu-item-danger[data-highlighted]) {
		background: var(--lq-danger-soft, #f9eded);
		outline-color: var(--lq-danger, #b42318);
	}
	:global(.lq-row-menu-question) {
		padding: 7px 10px 5px;
		font-size: 12.5px;
		font-weight: 600;
		color: var(--lq-text-secondary, #4f5158);
		overflow-wrap: anywhere;
	}
</style>

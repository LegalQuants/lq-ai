<script lang="ts">
	/**
	 * LqRowMenu — the "⋯" menu of a list row or a selected item (C29). Styled
	 * wrapper around bits-ui's headless DropdownMenu, as LqSwitch wraps its
	 * Switch: bits-ui gives the menu-button behaviour (`aria-haspopup="menu"`,
	 * `aria-expanded`, Enter, Space or Down to open, the arrow keys, Home, End
	 * and typing to move, Escape or Tab to close, focus back on the button).
	 *
	 * What this component adds is the confirm rule: an entry marked
	 * `confirm` or `destructive` never fires when chosen. The menu swaps
	 * to a confirmation step, a group named by the question ("Delete “NDA
	 * Review”?") holding the confirming entry and "Cancel", and focus moves to
	 * "Cancel". Only the confirming entry calls the entry's `onSelect`.
	 *
	 * - A pointer confirm within LQ_ROW_MENU_CONFIRM_DELAY (400 ms, exported
	 *   from ./listPattern) of arming is ignored, so a double-click on
	 *   "Archive" cannot arm and confirm in one gesture. A pointer "Cancel"
	 *   within the delay is ignored too, so the confirmation stays shown. A
	 *   keyboard confirm (Up, then Enter) or Cancel acts at once. Pointer-driven tests (Cypress) must
	 *   wait out the delay between the two clicks.
	 * - The menu disarms whenever it closes, by any route (Cancel, Escape, a
	 *   click outside, Tab away, or the page setting the bound `open` to
	 *   false), and whenever the armed entry leaves `items` or is disabled.
	 * - After a confirmed `onSelect`, `onAfterConfirm(item)` is
	 *   called. A page whose row then goes away MUST use it to move focus
	 *   somewhere sensible (the next row, the list, the search box): focus
	 *   returns to this menu's button, which is about to unmount.
	 * - Once the menu has fired an entry or begun to close, it is latched
	 *   (`rowMenuLatch`): it keeps drawing what it showed until it is off the
	 *   screen and takes no further choice, so the second click of a
	 *   double-click cannot land on an entry drawn in its place. Within
	 *   LQ_ROW_MENU_CONFIRM_DELAY of arming, a press just outside the (smaller)
	 *   confirmation neither closes the menu nor moves focus
	 *   (`rowMenuHoldsOutside`).
	 *
	 * Every decision is made by pure functions in ./listPattern.ts
	 * (`rowMenuInit`, `rowMenuSync`, `rowMenuDispatch`, `rowMenuClosesOnSelect`);
	 * this component only calls them.
	 *
	 *   <LqRowMenu
	 *     rowId={matter.id}
	 *     subject="NDA Review"
	 *     items={[
	 *       { id: 'fork', label: 'Fork as my own', onSelect: fork },
	 *       { id: 'archive', label: 'Archive', destructive: true, onSelect: archive }
	 *     ]}
	 *     onAfterConfirm={() => searchInput.focus()}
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
		LQ_ROW_MENU_UNLATCHED,
		rowMenuAccepts,
		rowMenuClosesOnSelect,
		rowMenuConfirmId,
		rowMenuConfirmTitle,
		rowMenuDispatch,
		rowMenuHoldsOutside,
		rowMenuInit,
		rowMenuLatch,
		rowMenuShownConfirm,
		rowMenuSync,
		rowMenuTriggerLabel,
		type LqRowMenuEvent,
		type LqRowMenuLatch,
		type LqRowMenuModel
	} from './listPattern';
	import type { LqRowMenuItem, LqVariant } from './types';

	/** Stable record identity, independent of display name and action IDs. */
	export let rowId: string | number;
	export let items: LqRowMenuItem[];
	export let subject = '';
	/** `ghost` (no border, in a row) or `outline` (beside a button, as on #09). */
	export let variant: Extract<LqVariant, 'ghost' | 'outline'> = 'ghost';
	/** Whether the menu is open. Bindable; normally left to the component. */
	export let open = false;
	/** The id of the entry awaiting confirmation, or null.
	 *  Bindable; normally left to the component. */
	export let confirmId: string | null = null;
	/** Render the open menu in <body> (default) so a scrolling ancestor cannot
	 *  clip it; false renders it in place. */
	export let portal = true;
	/** Called after a confirmed entry's `onSelect`; move focus here. */
	export let onAfterConfirm: ((item: LqRowMenuItem) => void) | undefined = undefined;
	let klass = '';
	export { klass as class };

	let cancelEl: HTMLElement | null = null;
	// Names the confirmation group by its question. bits-ui links the two
	// itself once mounted; stating it keeps the link in a server render too.
	// (The menu's contents only render when open, never in a page's server
	// render, so the random id cannot cause a hydration mismatch.)
	const questionId = `lq-row-menu-question-${Math.random().toString(36).slice(2, 10)}`;

	let menu: LqRowMenuModel = rowMenuInit(open, confirmId, items);
	// Set while the menu is on its way off the screen: see rowMenuLatch.
	let latch: LqRowMenuLatch = LQ_ROW_MENU_UNLATCHED;
	// Whether the confirming entry was last pressed with a pointer.
	let confirmByPointer = false;
	// Whether "Cancel" was last pressed with a pointer.
	let cancelByPointer = false;

	let currentRow = rowId;

	// A reused menu must never confirm the previous record's action.
	function syncFromPage(id: string | number, nextOpen: boolean, nextItems: LqRowMenuItem[]): void {
		if (currentRow !== id) {
			currentRow = id;
			confirmByPointer = cancelByPointer = false;
			latch = { closing: true, shown: null };
			publish(rowMenuInit(false, null, nextItems));
			return;
		}
		const synced = rowMenuSync(menu, nextOpen, nextItems);
		if (synced === menu) return;
		latch = rowMenuLatch(latch, menu, synced, nextItems);
		publish(synced);
	}
	$: syncFromPage(rowId, open, items);

	function publish(next: LqRowMenuModel): void {
		menu = next;
		open = next.open;
		confirmId = rowMenuConfirmId(next);
	}

	// What is drawn: the confirmation (while armed, or as it was while closing) or the list.
	$: armed = rowMenuShownConfirm(menu, latch, items);
	$: triggerLabel =
		($$restProps['aria-label'] as string | undefined) ?? rowMenuTriggerLabel(subject);

	async function dispatch(event: LqRowMenuEvent): Promise<void> {
		// A menu on its way off the screen takes no further choice.
		if (!rowMenuAccepts(latch, event)) return;
		const result = rowMenuDispatch(menu, event, items);
		confirmByPointer = false;
		cancelByPointer = false;
		latch = rowMenuLatch(latch, menu, result.model, items);
		publish(result.model);
		result.fire?.onSelect();
		if (result.fire && result.afterConfirm) onAfterConfirm?.(result.fire);
		if (result.focusCancel) {
			// The chosen entry has just unmounted; put focus on the safe choice.
			await tick();
			cancelEl?.focus();
		}
	}

	/**
	 * bits-ui moves focus between entries without scrolling (`preventScroll`), so in a
	 * menu capped short enough to scroll (400% zoom, W114) the focused entry is brought
	 * into view here.
	 */
	function revealFocused(event: FocusEvent): void {
		const entry = event.target;
		if (entry instanceof HTMLElement && entry !== event.currentTarget) {
			entry.scrollIntoView({ block: 'nearest' });
		}
	}

	/** A press just outside the confirmation right after arming: keep the menu and focus. */
	function holdOutside(event: PointerEvent): void {
		if (!rowMenuHoldsOutside(menu, performance.now())) return;
		event.preventDefault();
		setTimeout(() => cancelEl?.focus(), 0);
	}
</script>

<DropdownMenu.Root bind:open>
	<DropdownMenu.Trigger
		{...$$restProps}
		class="lq-row-menu-trigger lq-row-menu-trigger-{variant} {klass}"
		aria-label={triggerLabel}
	>
		<IconDots size={16} stroke={1.75} aria-hidden="true" />
	</DropdownMenu.Trigger>
	<DropdownMenu.Portal disabled={!portal}>
		<DropdownMenu.Content
			class="lq-row-menu"
			align="end"
			sideOffset={4}
			collisionPadding={8}
			onInteractOutside={holdOutside}
			onfocusin={revealFocused}
		>
			{#if armed}
				<DropdownMenu.Group class="lq-row-menu-confirm" aria-labelledby={questionId}>
					<DropdownMenu.GroupHeading class="lq-row-menu-question" id={questionId}>
						{rowMenuConfirmTitle(armed, subject)}
					</DropdownMenu.GroupHeading>
					<DropdownMenu.Item
						class={armed.destructive
							? 'lq-row-menu-item lq-row-menu-item-danger'
							: 'lq-row-menu-item'}
						data-lq-confirm=""
						closeOnSelect={false}
						onpointerdown={() => (confirmByPointer = true)}
						onkeydown={() => (confirmByPointer = false)}
						onSelect={() =>
							dispatch({ type: 'confirm', at: performance.now(), pointer: confirmByPointer })}
					>
						{armed.confirmLabel ?? armed.label}
					</DropdownMenu.Item>
					<DropdownMenu.Item
						class="lq-row-menu-item"
						data-lq-cancel=""
						closeOnSelect={false}
						bind:ref={cancelEl}
						onpointerdown={() => (cancelByPointer = true)}
						onkeydown={() => (cancelByPointer = false)}
						onSelect={() =>
							dispatch({ type: 'cancel', at: performance.now(), pointer: cancelByPointer })}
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
						closeOnSelect={rowMenuClosesOnSelect(item)}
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
		/* A menu or confirmation taller than the room beside its button (a long
		   name, phone landscape, 400% zoom) scrolls instead of leaving the screen.
		   The floor keeps the cap from hiding the overflow that makes the menu
		   flip: without it, a short list opened in a sliver of room fits there, and
		   the taller confirmation that replaces it is squeezed into that sliver.
		   The floor is 10rem, or half the viewport left after the button (34px),
		   its gap (4px a side) and the collision padding (8px a side) when that is
		   smaller: the better side always has that much, so the menu fits there
		   (rowMenuFloor in ./listPattern states the rule; W037, W114). */
		max-height: max(
			var(--bits-dropdown-menu-content-available-height),
			min(10rem, calc((100dvh - 58px) / 2))
		);
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: var(--lq-space-1, 4px);
		border: 1px solid var(--lq-border, #e4e4e7);
		border-radius: var(--lq-radius-input, 12px);
		background: var(--lq-raised, #ffffff);
		color: var(--lq-text, #111114);
		font-family: var(--lq-font-sans, inherit);
		font-size: 13.5px;
		box-shadow:
			0 4px 6px color-mix(in srgb, var(--lq-shadow-ink, #000000) 8%, transparent),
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

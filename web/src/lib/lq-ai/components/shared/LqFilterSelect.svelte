<script lang="ts">
	/**
	 * LqFilterSelect — one dropdown of a filter row (C42): a pill that reads
	 * "Status  Active ⌄" and opens a single-select list. Styled wrapper around
	 * bits-ui's headless Select, as LqSwitch wraps its Switch: bits-ui gives the
	 * button-and-listbox behaviour (Enter, Space or the arrow keys open it; the
	 * arrows, Home, End and typing move through it; Enter or Space picks; Escape
	 * closes it and focus returns to the pill), and this component gives the
	 * look.
	 *
	 * The pill's accessible name is "Status: Active", as on the boards, so the
	 * current choice is heard with the label. `value` is bindable. A value not
	 * among `options` (none given, or left behind when `options` change) is
	 * replaced by the first option's, in the binding too, and `onValueChange`
	 * is called; so give each filter its "All" or "Any" option first.
	 * Attributes such as `data-testid` go to the pill button.
	 *
	 *   <LqFilterSelect
	 *     label="Status"
	 *     options={[{ value: 'active', label: 'Active' }, { value: 'archived', label: 'Archived' }]}
	 *     bind:value={status}
	 *     onValueChange={(v) => reload()}
	 *   />
	 */
	import { Select } from 'bits-ui';
	import { IconCheck, IconChevronDown } from '@tabler/icons-svelte';
	import { tick } from 'svelte';
	import {
		filterChoiceTakes,
		filterKeyTypesAhead,
		filterMayOpen,
		filterSelected,
		filterTriggerLabel,
		filterValueCorrection
	} from './listPattern';
	import type { LqFilterOption } from './types';

	export let label: string;
	export let options: LqFilterOption[];
	export let value = options[0]?.value ?? '';
	export let onValueChange: ((value: string) => void) | undefined = undefined;
	export let disabled = false;
	/** The list this pill filters is reloading: the pill stays focusable
	 *  (aria-disabled) but does not open and ignores a choice. Use it instead
	 *  of `disabled` for the pill the person is using, so focus stays on it. */
	export let busy = false;
	/** Whether the list is open. Bindable; normally left to the component. */
	export let open = false;
	/** Render the open list in <body> (default) so a scrolling ancestor cannot
	 *  clip it; false renders it in place. */
	export let portal = true;
	let klass = '';
	export { klass as class };

	// Keep the binding on an option the pill shows: a value not among
	// `options` (or left behind when `options` change) becomes the first.
	function normalise(nextOptions: LqFilterOption[], current: string): void {
		const next = filterValueCorrection(nextOptions, current);
		if (next !== null) {
			value = next;
			onValueChange?.(next);
		}
	}
	$: normalise(options, value);

	$: selected = filterSelected(options, value);
	$: triggerLabel = filterTriggerLabel(label, options, value);
	$: items = options.map((option) => ({ value: option.value, label: option.label }));

	// The value bits-ui holds; bound so a choice it makes can be put back.
	let rootValue = '';
	$: rootValue = selected?.value ?? '';

	// bits-ui gives every key pressed on the closed pill to its type-ahead,
	// named keys included, so Tab would pick an option starting "Tab…" as
	// focus leaves. A choice made during a named key on the closed pill is
	// undone (filterKeyTypesAhead); letters still type ahead, and Enter,
	// Space and the arrows still open the list.
	let namedKeyDown = false;
	function onTriggerKeydown(event: KeyboardEvent): void {
		if (open || filterKeyTypesAhead(event.key)) return;
		namedKeyDown = true;
		setTimeout(() => (namedKeyDown = false), 0);
	}

	// A busy pill does not open (filterMayOpen).
	$: if (open && !filterMayOpen(busy)) open = false;

	function handleValueChange(next: string): void {
		if (!filterChoiceTakes(busy, namedKeyDown)) {
			const keep = selected?.value ?? '';
			rootValue = keep;
			void tick().then(() => (rootValue = keep));
			return;
		}
		value = next;
		onValueChange?.(next);
	}
</script>

<Select.Root
	type="single"
	bind:value={rootValue}
	onValueChange={handleValueChange}
	bind:open
	{items}
	{disabled}
>
	<Select.Trigger
		{...$$restProps}
		class="lq-filter-select {klass}"
		aria-label={triggerLabel}
		aria-disabled={busy ? 'true' : undefined}
		onkeydown={onTriggerKeydown}
	>
		<span class="lq-filter-select-label">{label}</span>
		<span class="lq-filter-select-value">{selected?.label ?? ''}</span>
		<IconChevronDown size={13} stroke={2} aria-hidden="true" class="lq-filter-select-chevron" />
	</Select.Trigger>
	<Select.Portal disabled={!portal}>
		<Select.Content class="lq-filter-select-list" sideOffset={4} align="start">
			{#each options as option (option.value)}
				<Select.Item value={option.value} label={option.label} class="lq-filter-select-option">
					<span class="lq-filter-select-option-label">{option.label}</span>
					<IconCheck size={14} stroke={2} aria-hidden="true" class="lq-filter-select-check" />
				</Select.Item>
			{/each}
		</Select.Content>
	</Select.Portal>
</Select.Root>

<style>
	:global(.lq-filter-select) {
		all: unset;
		box-sizing: border-box;
		height: 32px;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 0 10px 0 13px;
		border: 1px solid var(--lq-border, #e4e4e7);
		border-radius: var(--lq-radius-pill, 999px);
		background: var(--lq-raised, #ffffff);
		color: var(--lq-text, #111114);
		font-size: 13px;
		line-height: 1;
		white-space: nowrap;
		cursor: pointer;
	}
	:global(.lq-filter-select:hover) {
		border-color: var(--lq-border-strong, #80828a);
	}
	:global(.lq-filter-select:focus-visible) {
		outline: 2px solid var(--lq-accent, #111114);
		outline-offset: 2px;
	}
	:global(.lq-filter-select[data-disabled]),
	:global(.lq-filter-select[aria-disabled='true']) {
		cursor: not-allowed;
		opacity: 0.5;
	}
	:global(.lq-filter-select-label) {
		color: var(--lq-text-tertiary, #65676f);
	}
	:global(.lq-filter-select-value) {
		font-weight: 500;
	}
	:global(.lq-filter-select-chevron) {
		color: var(--lq-text-tertiary, #65676f);
	}

	/* The list is portaled to <body>, outside .lq-shell, so it sets its own
	   type. In dark it has no shadow (the ink token is transparent there) and
	   its border marks the edge. */
	:global(.lq-filter-select-list) {
		z-index: 50;
		box-sizing: border-box;
		min-width: max(var(--bits-select-anchor-width, 0px), 160px);
		max-height: min(var(--bits-select-content-available-height, 320px), 320px);
		overflow-y: auto;
		padding: var(--lq-space-1, 4px);
		border: 1px solid var(--lq-border, #e4e4e7);
		border-radius: var(--lq-radius-input, 12px);
		background: var(--lq-raised, #ffffff);
		color: var(--lq-text, #111114);
		font-family: var(--lq-font-sans, inherit);
		font-size: 13.5px;
		box-shadow: 0 4px 6px color-mix(in srgb, var(--lq-shadow-ink, #000000) 8%, transparent),
			0 2px 4px color-mix(in srgb, var(--lq-shadow-ink, #000000) 6%, transparent);
	}
	:global(.lq-filter-select-option) {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--lq-space-3, 12px);
		padding: 7px 10px;
		border-radius: var(--lq-radius-tile, 10px);
		cursor: pointer;
		outline: none;
	}
	/* Keyboard focus in the list is the highlighted option (focus stays on the
	   list). The fill alone is faint in dark, so a ring marks it in both themes. */
	:global(.lq-filter-select-option[data-highlighted]) {
		background: var(--lq-selected, #e9e9ec);
		outline: 1px solid var(--lq-border-strong, #80828a);
		outline-offset: -1px;
	}
	:global(.lq-filter-select-option[data-selected]) {
		font-weight: 600;
	}
	:global(.lq-filter-select-check) {
		visibility: hidden;
	}
	:global(.lq-filter-select-option[data-selected] .lq-filter-select-check) {
		visibility: visible;
	}
</style>

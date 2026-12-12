<script context="module" lang="ts">
	export type TabularExportFormat = 'xlsx' | 'csv';

	export interface TabularExportEntry {
		format: TabularExportFormat;
		label: string;
		hint: string;
		testId: string;
		select: () => void;
	}

	/** The menu's entries, each exporting its own format (main's test ids). */
	export function tabularExportEntries(
		onExport: (format: TabularExportFormat) => void
	): TabularExportEntry[] {
		return [
			{
				format: 'xlsx',
				label: 'Excel workbook (.xlsx)',
				hint: 'Citations are carried in cell comments.',
				testId: 'lq-tabres-export-xlsx',
				select: () => onExport('xlsx')
			},
			{
				format: 'csv',
				label: 'CSV (.csv)',
				hint: 'Citations are in a trailing citation_links column.',
				testId: 'lq-tabres-export-csv',
				select: () => onExport('csv')
			}
		];
	}
</script>

<script lang="ts">
	/**
	 * "Export" on a tabular result (board #20, C48): one button opening a menu
	 * of the two formats main offers as separate buttons. Built on bits-ui's
	 * DropdownMenu, as LqRowMenu is (whose trigger is a fixed "⋯" icon), so it
	 * has the same menu-button keyboard behaviour: Enter, Space or Down to
	 * open, the arrow keys to move, Escape or Tab to close, focus back on the
	 * button.
	 *
	 * Each entry keeps main's test id and says where the citations go, which
	 * main put in each button's tooltip. While an export runs the button says
	 * "Exporting…" and is marked `aria-disabled` (not `disabled`, so focus
	 * stays on it after the menu closes) and both entries are disabled; the
	 * page's `handleExport` also refuses a second export while one runs.
	 */
	import { DropdownMenu } from 'bits-ui';
	import { IconChevronDown } from '@tabler/icons-svelte';

	/** The format being exported, or null when none is running. */
	export let exportingFormat: TabularExportFormat | null = null;
	export let onExport: (format: TabularExportFormat) => void;
	/** Render the open menu in <body> (default); false renders it in place. */
	export let portal = true;
	/** Whether the menu is open. Bindable; normally left to the component. */
	export let open = false;

	$: formats = tabularExportEntries(onExport);
</script>

<DropdownMenu.Root bind:open>
	<DropdownMenu.Trigger
		class="lq-tabexport-trigger"
		aria-disabled={exportingFormat !== null ? 'true' : undefined}
		data-testid="lq-tabres-export"
	>
		{exportingFormat !== null ? 'Exporting…' : 'Export'}
		<IconChevronDown size={13} stroke={2} aria-hidden="true" />
	</DropdownMenu.Trigger>
	<DropdownMenu.Portal disabled={!portal}>
		<DropdownMenu.Content class="lq-tabexport-menu" align="end" sideOffset={4}>
			{#each formats as item (item.format)}
				<DropdownMenu.Item
					class="lq-tabexport-item"
					disabled={exportingFormat !== null}
					data-testid={item.testId}
					onSelect={item.select}
				>
					<span class="lq-tabexport-label">{item.label}</span>
					<span class="lq-tabexport-hint">{item.hint}</span>
				</DropdownMenu.Item>
			{/each}
		</DropdownMenu.Content>
	</DropdownMenu.Portal>
</DropdownMenu.Root>

<style>
	:global(.lq-tabexport-trigger) {
		box-sizing: border-box;
		height: 32px;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 0 14px;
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
	:global(.lq-tabexport-trigger:hover),
	:global(.lq-tabexport-trigger[data-state='open']) {
		/* Theme-dependent (a darkening in light, a lightening in dark). */
		background: var(--lq-surface-hover);
	}
	:global(.lq-tabexport-trigger[aria-disabled='true']) {
		opacity: 0.5;
		cursor: not-allowed;
	}
	:global(.lq-tabexport-trigger:focus-visible) {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}

	/* Portaled to <body>, outside .lq-shell: sets its own type. */
	:global(.lq-tabexport-menu) {
		z-index: 50;
		box-sizing: border-box;
		min-width: 220px;
		max-width: min(320px, calc(100vw - 32px));
		padding: var(--lq-space-1);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-input);
		background: var(--lq-raised);
		color: var(--lq-text);
		font-family: inherit;
		font-size: 13.5px;
		box-shadow:
			0 4px 6px color-mix(in srgb, var(--lq-shadow-ink) 8%, transparent),
			0 2px 4px color-mix(in srgb, var(--lq-shadow-ink) 6%, transparent);
		outline: none;
	}
	:global(.lq-tabexport-item) {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 7px 10px;
		border-radius: var(--lq-radius-tile);
		cursor: pointer;
		outline: none;
	}
	:global(.lq-tabexport-item[data-disabled]) {
		opacity: 0.5;
		cursor: not-allowed;
	}
	:global(.lq-tabexport-item[data-highlighted]) {
		background: var(--lq-selected);
		outline: 1px solid var(--lq-border-strong);
		outline-offset: -1px;
	}
	:global(.lq-tabexport-hint) {
		font-size: 12px;
		color: var(--lq-text-secondary);
	}
</style>

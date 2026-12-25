<script lang="ts">
	/**
	 * AliasTable — the admin view of model_aliases (D0.5; board #39).
	 *
	 * Renders one row per configured alias with name / provider / model /
	 * fallback-count, "Edit" and a ⋯ menu holding Delete (C29). Delete confirms
	 * inside the menu with the wording the page's confirm dialog used. Parent
	 * owns the data + handlers so this component is purely presentational.
	 *
	 * With the provider-key status (`keys`), an alias whose provider has no key
	 * set reads "· key not set" in red (C26), by the Provider keys page's own
	 * rule (`aliasKeyState`). Without it (`keys` null) nothing is marked: the
	 * page says the status could not be loaded.
	 */
	import { tick } from 'svelte';
	import type { Alias, ProviderKeyStatus } from '../api/admin';
	import { aliasDeleteConfirmTitle, aliasKeyState } from '../admin/overview';
	import LqRowMenu from './shared/LqRowMenu.svelte';
	import type { LqRowMenuItem } from './shared/types';

	export let aliases: Alias[] = [];
	export let onEdit: (alias: Alias) => void = () => undefined;
	/** Called once the person has confirmed Delete in the row's menu. */
	export let onDelete: (alias: Alias) => void | Promise<void> = () => undefined;
	export let busy: boolean = false;
	/** Provider-key status rows, or null when they were not loaded. */
	export let keys: ProviderKeyStatus[] | null = null;

	let rootEl: HTMLElement | null = null;

	function menuFor(alias: Alias, busy: boolean): LqRowMenuItem[] {
		return [
			{
				id: 'delete',
				label: 'Delete',
				destructive: true,
				disabled: busy,
				confirmTitle: aliasDeleteConfirmTitle(alias),
				confirmLabel: 'Delete',
				onSelect: () => void deleteThen(alias)
			}
		];
	}

	// The row may go away after Delete. Once the page's handler has finished,
	// focus that was on the row (now gone, so on the page body) moves to the
	// table; after a failure the row and its menu button stay, and so does focus.
	async function deleteThen(alias: Alias): Promise<void> {
		await onDelete(alias);
		await tick();
		if (typeof document === 'undefined' || !rootEl) return;
		const active = document.activeElement;
		if (!active || active === document.body || !active.isConnected) rootEl.focus();
	}

	// While the delete runs, focus is on the table rather than on the menu.
	function afterConfirm(): void {
		rootEl?.focus();
	}

	$: anyWithoutKey = keys !== null && aliases.some((a) => aliasKeyState(a, keys) === 'not-set');
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard users scroll this region with the arrow keys) -->
<div
	class="border lq-t-border rounded-[var(--lq-radius-list)] lq-alias-table"
	data-testid="lq-ai-alias-table"
	tabindex="0"
	bind:this={rootEl}
	aria-label="Model aliases"
	role="region"
>
	<table class="w-full text-sm lq-alias-grid">
		<thead class="lq-t-inset text-xs lq-t-text2">
			<tr>
				<th class="text-left px-3 py-2">Alias</th>
				<th class="text-left px-3 py-2">Provider</th>
				<th class="text-left px-3 py-2">Model</th>
				<th class="text-left px-3 py-2">Fallback</th>
				<th class="text-right px-3 py-2"><span class="sr-only">Actions</span></th>
			</tr>
		</thead>
		<tbody>
			{#if aliases.length === 0}
				<tr>
					<td colspan="5" class="px-3 py-6 text-center lq-t-text2" data-testid="lq-ai-alias-table-empty">
						No aliases configured.
					</td>
				</tr>
			{:else}
				{#each aliases as alias (alias.name)}
					{@const keyState = aliasKeyState(alias, keys)}
					<tr
						class="border-t lq-t-border"
						data-testid="lq-ai-alias-row"
						data-alias-name={alias.name}
					>
						<td class="px-3 py-2 font-medium lq-alias-name">{alias.name}</td>
						<td class="px-3 py-2 lq-t-text2">
							{alias.provider}{#if keyState === 'not-set'}<span
									class="lq-alias-no-key"
									data-testid="lq-ai-alias-no-key"> · key not set</span
								>{/if}
						</td>
						<td class="px-3 py-2 lq-t-text2 font-mono text-xs lq-alias-model">
							{alias.model}
						</td>
						<td class="px-3 py-2 lq-t-text2 text-xs">
							{alias.fallback.length > 0
								? `${alias.fallback.length} fallback${alias.fallback.length === 1 ? '' : 's'}`
								: '—'}
						</td>
						<td class="px-3 py-2 text-right">
							<span class="lq-alias-actions">
								<button
									type="button"
									class="text-xs px-2 py-1 rounded-[var(--lq-radius-pill)] border lq-t-border-strong lq-t-hover"
									on:click={() => onEdit(alias)}
									disabled={busy}
									data-testid="lq-ai-alias-edit-btn"
								>
									Edit
								</button>
								<LqRowMenu
									rowId={alias.name}
									subject={`alias ${alias.name}`}
									items={menuFor(alias, busy)}
									onAfterConfirm={afterConfirm}
									data-testid="lq-ai-alias-menu"
								/>
							</span>
						</td>
					</tr>
				{/each}
			{/if}
		</tbody>
	</table>
</div>
{#if anyWithoutKey}
	<p class="lq-alias-footnote" data-testid="lq-ai-alias-no-key-note">
		An alias marked “key not set” points at a provider that shows as “Not set” under Admin ›
		Provider keys: the gateway has no working key for it.
	</p>
{/if}

<style>
	/* Narrow screens scroll the table sideways inside its frame, never the page. */
	.lq-alias-table {
		overflow-x: auto;
		/* Holds the header's visually hidden "Actions" inside the frame: without a
		   positioned ancestor it widened the page at 375 px. */
		position: relative;
	}
	.lq-alias-grid {
		min-width: 560px;
	}
	.lq-alias-grid th {
		white-space: nowrap;
	}
	.lq-alias-table:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-alias-name,
	.lq-alias-model {
		overflow-wrap: anywhere;
	}
	.lq-alias-actions {
		white-space: nowrap;
		display: inline-flex;
		align-items: center;
		gap: var(--lq-space-1);
	}
	/* A problem is red (C26): the alias's provider has no key set. */
	.lq-alias-no-key {
		color: var(--lq-error-text);
	}
	.lq-alias-footnote {
		margin: var(--lq-space-2) 0 0;
		font-size: 12.5px;
		color: var(--lq-error-text);
	}
	/* Colour tokens replacing Tailwind palette utilities (S1-1b). */
	.lq-t-border {
		border-color: var(--lq-border);
	}
	.lq-t-border-strong {
		border-color: var(--lq-border-strong);
	}
	.lq-t-hover:hover {
		background-color: var(--lq-surface-hover);
	}
	/* Shaded with the surface tone, sentence case (C52), as the shared list table. */
	.lq-t-inset {
		background-color: var(--lq-surface-muted);
	}
	.lq-t-text2 {
		color: var(--lq-text-secondary);
	}
</style>

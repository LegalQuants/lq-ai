<script lang="ts">
	import { IconLock } from '@tabler/icons-svelte';
	/**
	 * /lq-ai/admin/audit-log — admin audit-log filter + paginated view (D3-coverage).
	 *
	 * Backed by ``GET /api/v1/admin/audit-log``. Admin-gated; non-admins
	 * see a flash error and are routed back to /lq-ai.
	 *
	 * Filters compose with AND on the server. Each filter has a sensible
	 * empty state — leaving a field blank means "any". The privilege
	 * dropdown is tri-state (any / privileged / non-privileged).
	 *
	 * Pagination is cursor-based; ``next_cursor`` carries forward into
	 * the next page request, and the table accumulates rows on
	 * "Load more" so an investigator can scroll a continuous timeline.
	 * Changing any filter resets the cursor + accumulation.
	 *
	 * A row's time is a button: it shows the whole entry in the right sidebar
	 * (board #38, C19; `AuditEntryPanel`), and focus moves there and back. The
	 * table keeps every column. A selected entry that a reload or a filter no
	 * longer lists is dropped; a failed reload keeps the rows already shown.
	 */
	import { onDestroy, onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';

	import { auditLogApi } from '$lib/lq-ai/api';
	import { auth } from '$lib/lq-ai/auth/store';
	import type { AuditLogEntry, AuditLogFilters } from '$lib/lq-ai/api/auditLog';
	import { keepSelectedEntry } from '$lib/lq-ai/admin/auditEntry';
	import { guardThen } from '$lib/lq-ai/admin/gates';
	import AuditEntryPanel from '$lib/lq-ai/components/AuditEntryPanel.svelte';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import {
		focusRightSidebar,
		rightSidebarLocation,
		rightSidebarSelected,
		usePageShell
	} from '$lib/lq-ai/rightSidebar';

	let rows: AuditLogEntry[] = [];
	let nextCursor: string | null = null;
	let loading = false;
	let listError: string | null = null;

	// Filter form state. ``privilegeMarked`` is a tri-state string mapped
	// to boolean | null on submit; the rest are plain inputs.
	let privilegeMarked: 'any' | 'true' | 'false' = 'any';
	let routedTier: '' | '1' | '2' | '3' | '4' | '5' = '';
	let action = '';
	let userId = '';
	let since = '';
	let until = '';
	let limit = 50;

	$: filters = (): AuditLogFilters => ({
		privilege_marked: privilegeMarked === 'any' ? null : privilegeMarked === 'true',
		routed_inference_tier: routedTier === '' ? null : (Number(routedTier) as 1 | 2 | 3 | 4 | 5),
		action: action.trim() || null,
		user_id: userId.trim() || null,
		since: since ? new Date(since).toISOString() : null,
		until: until ? new Date(until).toISOString() : null,
		limit
	});

	async function load(reset: boolean) {
		loading = true;
		listError = null;
		try {
			const page = await auditLogApi.listAuditLog({
				...filters(),
				cursor: reset ? null : nextCursor
			});
			rows = reset ? page.items : [...rows, ...page.items];
			nextCursor = page.next_cursor;
		} catch (e) {
			console.error('audit-log: load failed', e);
			listError = e instanceof Error ? e.message : 'Failed to load audit log';
		} finally {
			loading = false;
		}
	}

	async function applyFilters() {
		await load(true);
	}

	async function loadMore() {
		await load(false);
	}

	function resetFilters() {
		privilegeMarked = 'any';
		routedTier = '';
		action = '';
		userId = '';
		since = '';
		until = '';
		limit = 50;
		applyFilters();
	}

	function formatTimestamp(iso: string): string {
		try {
			return new Date(iso).toLocaleString();
		} catch {
			return iso;
		}
	}

	function formatDetails(d: Record<string, unknown> | null): string {
		if (!d) return '';
		try {
			return JSON.stringify(d);
		} catch {
			return '';
		}
	}

	// The guard (`guardThen`): sign-in without a session, back to /lq-ai
	// without admin rights, and no request either way.
	onMount(() => guardThen($auth.user, goto, '/lq-ai/admin/audit-log', () => load(true)));

	// The page title in the shell header (interface-redesign S2-2).
	const pageShell = usePageShell({ title: 'Audit log' });

	// ── The selected entry (the right sidebar; board #38, C19) ──────────────
	$: location = rightSidebarLocation($page.url.pathname, $page.url.search);
	// Read back from the shell: closing the sidebar drops the selection
	// without telling the page.
	$: selectedId =
		$rightSidebarSelected?.page === location
			? ((($rightSidebarSelected.value.props as { entry?: AuditLogEntry }).entry?.id as
					| string
					| undefined) ?? null)
			: null;

	function entryPanel(entry: AuditLogEntry) {
		return {
			label: 'Audit entry',
			component: AuditEntryPanel,
			props: { entry }
		};
	}

	/** The row whose entry the person opened: focus goes back there when they close it. */
	let returnFocusId: string | null = null;

	function dropSelection(): void {
		returnFocusId = null;
		pageShell.clearSelection();
	}

	async function toggleEntry(entry: AuditLogEntry): Promise<void> {
		if (selectedId === entry.id) {
			dropSelection();
			return;
		}
		pageShell.select(location, entryPanel(entry));
		returnFocusId = entry.id;
		// Focus moves into the entry (the sidebar's close button), so on a phone
		// it is not left under the sheet; closing brings it back to the row.
		await tick();
		focusRightSidebar();
	}

	function rowButton(id: string): HTMLElement | null {
		if (typeof document === 'undefined') return null;
		return document.querySelector<HTMLElement>(`[data-audit-entry-id="${CSS.escape(id)}"]`);
	}

	// The sidebar's Close (or Escape) clears the selection: return focus to the
	// row it was opened from. The sidebar first focuses its toggle, so wait a turn.
	let destroyed = false;
	const stopFollowing = rightSidebarSelected.subscribe((selected) => {
		if (selected !== null || !returnFocusId) return;
		const id = returnFocusId;
		returnFocusId = null;
		setTimeout(() => {
			if (!destroyed) rowButton(id)?.focus();
		}, 0);
	});
	onDestroy(() => {
		destroyed = true;
		stopFollowing();
	});

	// The sidebar's props are a snapshot: show the selected entry again from
	// the current rows, and drop it once a reload or a filter no longer lists it.
	$: refreshSelection(rows);
	function refreshSelection(current: AuditLogEntry[]): void {
		if (!selectedId) return;
		const kept = keepSelectedEntry(current, selectedId);
		if (kept) pageShell.refreshSelection(location, entryPanel(kept));
		else dropSelection();
	}
</script>

<svelte:head>
	<title>Audit log — LQ.AI admin</title>
</svelte:head>

<div class="p-4 max-w-7xl mx-auto" data-testid="lq-ai-admin-audit-log">
	<header class="mb-4">
		<LqText as="p" size="12" tone="tertiary" class="mt-1">
			Every state-changing API call writes one row here (PRD §5.3). Filters compose with AND;
			leaving a field blank means "any". Most-recent rows first.
		</LqText>
	</header>

	<form
		class="lq-filter-bar grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-4"
		on:submit|preventDefault={applyFilters}
		data-testid="lq-ai-admin-audit-log-filters"
	>
		<label class="flex flex-col">
			<LqText as="span" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide" class="mb-1">Privilege</LqText>
			<select
				bind:value={privilegeMarked}
				class="rounded-[var(--lq-radius-input)] lq-t-border-strong text-sm"
				data-testid="lq-ai-audit-filter-privilege"
			>
				<option value="any">Any</option>
				<option value="true">Privileged only</option>
				<option value="false">Non-privileged only</option>
			</select>
		</label>

		<label class="flex flex-col">
			<LqText as="span" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide" class="mb-1">Routed tier</LqText>
			<select
				bind:value={routedTier}
				class="rounded-[var(--lq-radius-input)] lq-t-border-strong text-sm"
				data-testid="lq-ai-audit-filter-tier"
			>
				<option value="">Any</option>
				<option value="1">Tier 1 — on-prem</option>
				<option value="2">Tier 2 — private cloud</option>
				<option value="3">Tier 3 — ZDR commercial</option>
				<option value="4">Tier 4 — standard commercial</option>
				<option value="5">Tier 5 — consumer</option>
			</select>
		</label>

		<label class="flex flex-col">
			<LqText as="span" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide" class="mb-1">Action (exact)</LqText>
			<input
				type="text"
				placeholder="e.g. chat.message_sent"
				bind:value={action}
				class="rounded-[var(--lq-radius-input)] lq-t-border-strong text-sm"
				data-testid="lq-ai-audit-filter-action"
			/>
		</label>

		<label class="flex flex-col">
			<LqText as="span" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide" class="mb-1">User ID (UUID)</LqText>
			<input
				type="text"
				placeholder="00000000-0000-…"
				bind:value={userId}
				class="rounded-[var(--lq-radius-input)] lq-t-border-strong text-sm font-mono"
				data-testid="lq-ai-audit-filter-user"
			/>
		</label>

		<label class="flex flex-col">
			<LqText as="span" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide" class="mb-1">Since</LqText>
			<input
				type="datetime-local"
				bind:value={since}
				class="rounded-[var(--lq-radius-input)] lq-t-border-strong text-sm"
				data-testid="lq-ai-audit-filter-since"
			/>
		</label>

		<label class="flex flex-col">
			<LqText as="span" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide" class="mb-1">Until</LqText>
			<input
				type="datetime-local"
				bind:value={until}
				class="rounded-[var(--lq-radius-input)] lq-t-border-strong text-sm"
				data-testid="lq-ai-audit-filter-until"
			/>
		</label>

		<div class="col-span-full flex items-center gap-2 justify-end">
			<button
				type="button"
				class="lq-btn-secondary"
				on:click={resetFilters}
				data-testid="lq-ai-audit-filter-reset"
			>
				Reset
			</button>
			<button
				type="submit"
				class="lq-btn-primary"
				disabled={loading}
				data-testid="lq-ai-audit-filter-apply"
			>
				{loading ? 'Loading…' : 'Apply filters'}
			</button>
		</div>
	</form>

	{#if listError}
		<div
			class="px-3 py-2 rounded-[var(--lq-radius-input)] border lq-t-error-border lq-t-error-bg lq-t-error-strong text-sm mb-3"
			data-testid="lq-ai-admin-audit-log-error"
		>
			{listError}
		</div>
	{/if}

	<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard users scroll this region with the arrow keys) -->
	<div
		class="lq-table-wrap overflow-x-auto"
		role="region"
		aria-label="Audit log entries"
		tabindex="0"
	>
		<LqText as="table" size="14" tone="primary" class="min-w-full" data-testid="lq-ai-admin-audit-log-table">
			<thead class="lq-thead">
				<tr>
					<LqText as="th" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide" class="px-2 py-1 text-left">Timestamp</LqText>
					<LqText as="th" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide" class="px-2 py-1 text-left">Action</LqText>
					<LqText as="th" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide" class="px-2 py-1 text-left">User</LqText>
					<LqText as="th" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide" class="px-2 py-1 text-left">Resource</LqText>
					<LqText as="th" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide" class="px-2 py-1 text-left">Priv</LqText>
					<LqText as="th" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide" class="px-2 py-1 text-left">Tier</LqText>
					<LqText as="th" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide" class="px-2 py-1 text-left">Provider</LqText>
					<LqText as="th" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide" class="px-2 py-1 text-left">IP</LqText>
					<LqText as="th" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide" class="px-2 py-1 text-left">Details</LqText>
				</tr>
			</thead>
			<tbody>
				{#each rows as r (r.id)}
					<tr
						class="lq-row align-top"
						class:lq-privileged-row={r.privilege_marked}
						class:lq-selected-row={selectedId === r.id}
						aria-current={selectedId === r.id ? 'true' : undefined}
					>
						<LqText as="td" size="12" tone="tertiary" class="px-2 py-1 font-mono whitespace-nowrap"
							><button
								type="button"
								class="lq-entry-button"
								aria-pressed={selectedId === r.id}
								aria-label="{formatTimestamp(r.timestamp)}, {r.action}: show the whole entry"
								data-audit-entry-id={r.id}
								data-testid="lq-ai-audit-entry-open"
								on:click={() => void toggleEntry(r)}>{formatTimestamp(r.timestamp)}</button
							></LqText>
						<LqText as="td" size="14" tone="primary" class="px-2 py-1 font-mono">{r.action}</LqText>
						<LqText as="td" size="14" tone="primary" class="px-2 py-1 font-mono truncate max-w-[12ch]" title={r.user_id ?? ''}>
							{r.user_id ?? '—'}
						</LqText>
						<LqText as="td" size="14" tone="primary" class="px-2 py-1">
							{r.resource_type}{#if r.resource_id}/<span class="full-resource-id">{r.resource_id}</span><span class="short-resource-id" title={r.resource_id}>{r.resource_id.slice(0, 8)}…</span>{/if}
						</LqText>
						<td class="px-2 py-1">
							{#if r.privilege_marked}
								<span class="lq-privilege-chip px-1.5 py-0.5 rounded-[var(--lq-radius-pill)] text-[10px]">
									<IconLock size={10} stroke={2} aria-hidden="true" />
									{r.privilege_basis ?? 'yes'}
								</span>
							{:else}
								—
							{/if}
						</td>
						<LqText as="td" size="14" tone="primary" class="px-2 py-1">{r.routed_inference_tier ?? '—'}</LqText>
						<LqText as="td" size="14" tone="primary" class="px-2 py-1 font-mono">{r.routed_provider ?? '—'}</LqText>
						<LqText as="td" size="14" tone="primary" class="px-2 py-1 font-mono">{r.ip_address ?? '—'}</LqText>
						<LqText as="td" size="14" tone="primary" class="px-2 py-1 font-mono truncate max-w-[28ch]" title={formatDetails(r.details)}>
							{formatDetails(r.details)}
						</LqText>
					</tr>
				{:else}
					<tr>
						<LqText as="td" size="14" tone="tertiary" colspan="9" class="px-2 py-6 text-center">
							{loading ? 'Loading…' : 'No audit entries match.'}
						</LqText>
					</tr>
				{/each}
			</tbody>
		</LqText>
	</div>

	{#if nextCursor}
		<div class="flex justify-center mt-3">
			<button
				type="button"
				class="lq-btn-secondary"
				on:click={loadMore}
				disabled={loading}
				data-testid="lq-ai-admin-audit-log-load-more"
			>
				{loading ? 'Loading…' : 'Load more'}
			</button>
		</div>
	{/if}
</div>

<style>
	.lq-filter-bar {
		padding: var(--lq-space-3);
		border-radius: var(--lq-radius-card);
		border: 1px solid var(--lq-border);
		background: var(--lq-inset);
	}

	.lq-table-wrap {
		container: audit-entries / inline-size;
		border-radius: var(--lq-radius);
		border: 1px solid var(--lq-border);
	}

	.lq-table-wrap:focus-visible {
		outline: 2px solid var(--lq-text);
		outline-offset: 2px;
	}

	.lq-table-wrap :global(th) {
		white-space: nowrap;
	}
	.full-resource-id {
		display: none;
	}

	/* Nine columns need room for identifiers even when the shell's sidebar is open. */
	@container audit-entries (max-width: 60rem) {
		.lq-table-wrap :global(table) {
			min-width: 60rem;
		}
		.lq-row :global(td) {
			white-space: normal;
			overflow-wrap: anywhere;
		}
		.lq-row :global(td:not(:nth-child(6))) {
			/* All fields except the single-digit tier can carry long values. */
			min-width: 14ch;
			max-width: 28ch;
		}
		.full-resource-id {
			display: inline;
		}
		.short-resource-id {
			display: none;
		}
		.lq-table-wrap :global(td[colspan]) {
			text-align: left;
		}
	}

	.lq-thead {
		background: var(--lq-inset);
		color: var(--lq-text-secondary);
	}

	.lq-row {
		border-top: 1px solid var(--lq-border);
	}

	/* The selected entry (shown in the right sidebar). A privileged row keeps its
	   governance tint; the selection adds an inset edge so both stay visible. */
	.lq-selected-row {
		background-color: var(--lq-selected);
		box-shadow: inset 3px 0 0 var(--lq-text);
	}
	.lq-entry-button {
		border: 0;
		padding: 0;
		background: transparent;
		color: var(--lq-text);
		font: inherit;
		text-align: left;
		text-decoration: underline;
		text-decoration-color: var(--lq-border-strong);
		text-underline-offset: 2px;
		cursor: pointer;
	}
	.lq-entry-button:hover {
		text-decoration-color: currentColor;
	}
	.lq-entry-button:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
		border-radius: var(--lq-radius-sm);
	}

	.lq-btn-primary {
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		border: 0;
		border-radius: var(--lq-radius-pill);
		padding: 6px 12px;
		font-size: 14px;
		font-weight: 500;
		cursor: pointer;
	}
	.lq-btn-primary:disabled { opacity: 0.5; cursor: not-allowed; }

	.lq-btn-secondary {
		background: transparent;
		color: var(--lq-text-secondary);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		padding: 6px 12px;
		font-size: 13.5px;
		cursor: pointer;
	}
	.lq-btn-secondary:hover { background: var(--lq-inset); }
	.lq-btn-secondary:disabled { opacity: 0.5; cursor: not-allowed; }

	/* Colour tokens replacing Tailwind palette utilities (S1-1b). */
	.lq-t-border-strong {
		border-color: var(--lq-border-strong);
	}
	.lq-t-error-bg {
		background-color: var(--lq-error-bg);
	}
	.lq-t-error-border {
		border-color: var(--lq-error-border);
	}
	.lq-t-error-strong {
		color: var(--lq-error-text);
	}
	/* A privilege-marked entry is governance (ADR 0045 §1): the governance tint on the row,
	   and a chip in governance text and edge with the lock. */
	.lq-privileged-row {
		background-color: var(--lq-governance-soft);
	}
	.lq-privilege-chip {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		background-color: var(--lq-governance-soft);
		color: var(--lq-governance);
		border: 1px solid var(--lq-governance-border);
	}
</style>

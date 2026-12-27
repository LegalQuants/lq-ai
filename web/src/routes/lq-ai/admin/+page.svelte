<script lang="ts">
	/**
	 * /lq-ai/admin — the Admin overview (board #50; C54, C26): one line per
	 * area, linking to it, with what is known about it now.
	 *
	 * The guard is the audit log's and the models page's: no session goes to
	 * sign-in, a non-admin goes back to /lq-ai, and no request is made before
	 * it passes. The status lines come from the same read-only admin requests
	 * the areas' own pages make, each settled on its own: one failing says
	 * "Could not load …" on its line and leaves the others alone. Areas whose
	 * line is a description make no request.
	 */
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { IconAlertTriangle, IconChevronRight } from '@tabler/icons-svelte';

	import { adminApi, auditLogApi, intakeBridgesApi } from '$lib/lq-ai/api';
	import { auth } from '$lib/lq-ai/auth/store';
	import { guardThen } from '$lib/lq-ai/admin/gates';
	import { ADMIN_AREA_ICONS } from '$lib/lq-ai/admin/icons';
	import {
		LOADING,
		STATIC_LINES,
		auditLine,
		intakeLine,
		modelsLine,
		providerKeysLine,
		settle,
		researchLine,
		type Outcome,
		type StatusLine
	} from '$lib/lq-ai/admin/overview';
	import type { Alias, ProviderKeyStatus, ToolProviderStatus } from '$lib/lq-ai/api/admin';
	import type { AuditLogEntry } from '$lib/lq-ai/api/auditLog';
	import type { IntakeBridgesList } from '$lib/lq-ai/api/intakeBridges';
	import { ADMIN_AREAS, type AdminAreaId } from '$lib/lq-ai/nav';
	import { usePageShell } from '$lib/lq-ai/rightSidebar';

	let allowed = false;
	let audit: Outcome<{ items: AuditLogEntry[] }> = LOADING;
	let aliases: Outcome<{ data: Alias[] }> = LOADING;
	let keys: Outcome<{ provider_keys: ProviderKeyStatus[] }> = LOADING;
	let sources: Outcome<{ tool_providers: ToolProviderStatus[] }> = LOADING;
	let intake: Outcome<IntakeBridgesList> = LOADING;

	$: lines = {
		'audit-log': auditLine(audit),
		models: modelsLine(aliases, keys),
		'provider-keys': providerKeysLine(keys),
		'research-sources': researchLine(sources),
		'intake-bridges': intakeLine(intake)
	} as Partial<Record<AdminAreaId, StatusLine>>;
	// Worked out here, not by a function the template calls, so each line
	// redraws when its request settles.
	$: entries = ADMIN_AREAS.map((area) => ({
		area,
		line: lines[area.id] ?? ({ text: STATIC_LINES[area.id] ?? '', tone: 'neutral' } as StatusLine)
	}));

	/**
	 * Runs only after the guard. Each line is set as its own request settles,
	 * so one slow read never holds the others on "Loading…".
	 */
	function loadOverview(): Promise<unknown> {
		allowed = true;
		return Promise.allSettled([
			settle(auditLogApi.listAuditLog({ limit: 1 }), (o) => (audit = o)),
			settle(adminApi.listAliases(), (o) => (aliases = o)),
			settle(adminApi.listProviderKeys(), (o) => (keys = o)),
			settle(adminApi.listToolProviders(), (o) => (sources = o)),
			settle(intakeBridgesApi.listIntakeBridges(), (o) => (intake = o))
		]);
	}

	onMount(() => guardThen($auth.user, goto, '/lq-ai/admin', loadOverview));

	// The page title in the shell header (interface-redesign S2-2).
	usePageShell({ title: 'Admin' });
</script>

<svelte:head>
	<title>Admin — LQ.AI</title>
</svelte:head>

<div class="lq-admin-overview" data-testid="lq-ai-admin-overview">
	{#if allowed}
		<ul class="lq-admin-overview-list" aria-label="Admin areas">
			{#each entries as { area, line } (area.id)}
				<li>
					<a class="lq-admin-overview-row" href={area.route} data-admin-area={area.id}>
						<span class="lq-admin-overview-icon" aria-hidden="true">
							<svelte:component this={ADMIN_AREA_ICONS[area.id]} size={17} stroke={1.75} />
						</span>
						<span class="lq-admin-overview-text">
							<span class="lq-admin-overview-label">{area.label}</span>
							<span
								class="lq-admin-overview-status"
								class:lq-admin-overview-muted={line.tone === 'muted'}
								class:lq-admin-overview-problem={line.tone === 'problem'}
								data-tone={line.tone}
							>
								{#if line.tone === 'problem'}
									<IconAlertTriangle size={13} stroke={1.75} aria-hidden="true" />
									<span class="sr-only">Problem:</span>
								{/if}
								{line.text}
							</span>
						</span>
						<IconChevronRight size={16} stroke={1.75} aria-hidden="true" class="lq-admin-overview-chevron" />
					</a>
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.lq-admin-overview {
		padding: var(--lq-space-6) var(--lq-space-5);
		max-width: 760px;
		margin: 0 auto;
		width: 100%;
	}
	.lq-admin-overview-list {
		list-style: none;
		margin: 0;
		padding: 0;
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		background: var(--lq-raised);
		overflow: hidden;
	}
	.lq-admin-overview-list li + li {
		border-top: 1px solid var(--lq-border);
	}
	.lq-admin-overview-row {
		display: flex;
		align-items: center;
		gap: var(--lq-space-3);
		padding: var(--lq-space-3) var(--lq-space-4);
		color: var(--lq-text);
		text-decoration: none;
	}
	.lq-admin-overview-row:hover {
		background: var(--lq-surface-hover);
	}
	.lq-admin-overview-row:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: -2px;
	}
	.lq-admin-overview-icon {
		display: inline-flex;
		flex: none;
		color: var(--lq-text-secondary);
	}
	.lq-admin-overview-text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.lq-admin-overview-label {
		font-size: 14px;
		font-weight: 600;
	}
	.lq-admin-overview-status {
		display: inline-flex;
		align-items: baseline;
		gap: 4px;
		font-size: 13px;
		color: var(--lq-text-secondary);
		overflow-wrap: anywhere;
	}
	.lq-admin-overview-status :global(svg) {
		flex: none;
		align-self: center;
	}
	/* What could not be loaded is said in the line's own grey, never red. */
	.lq-admin-overview-muted {
		font-style: italic;
	}
	/* A problem is red (C26): the alias whose provider has no key set. */
	.lq-admin-overview-problem {
		color: var(--lq-error-text);
	}
	.lq-admin-overview-row :global(.lq-admin-overview-chevron) {
		flex: none;
		color: var(--lq-text-tertiary);
	}
</style>

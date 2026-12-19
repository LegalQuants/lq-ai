<script lang="ts">
	import LqToneIcon from '$lib/lq-ai/components/shared/LqToneIcon.svelte';
	/**
	 * /lq-ai/admin/community-skills — DE-263 community skill installer.
	 *
	 * Catalog list (search + attestation state + installed indication) →
	 * detail panel with the FULL SKILL.md body and raw frontmatter
	 * (transparency principle: the operator reviews the actual work
	 * product before installing) → install with confirm dialog.
	 *
	 * The catalog is served from the local `skills/community` submodule
	 * checkout (ADR 0041) — never a network fetch. Refresh path:
	 * `git submodule update --remote skills/community` on the host.
	 */
	import { onMount } from 'svelte';

	import { communitySkillsApi, teamsApi } from '$lib/lq-ai/api';
	import type { TeamSummary } from '$lib/lq-ai/types';
	import { LQAIApiError } from '$lib/lq-ai/api/client';
	import type {
		CommunityCatalogResponse,
		CommunitySkillDetail
	} from '$lib/lq-ai/api/communitySkills';
	import {
		attestationLabel,
		catalogEmptyMessage,
		filterCatalog,
		installButtonState,
		installConfirmMessage,
		shortSha
	} from './page-helpers';
	import { usePageShell } from '$lib/lq-ai/rightSidebar';
	import { installationRequest } from '$lib/lq-ai/admin/gates';

	let catalog: CommunityCatalogResponse | null = null;
	let loading = false;
	let listError: string | null = null;
	let actionError: string | null = null;
	let actionSuccess: string | null = null;

	let query = '';
	let detail: CommunitySkillDetail | null = null;
	let detailError: string | null = null;
	let detailLoadingSlug: string | null = null;
	let pendingInstallSlug: string | null = null;
	let teams: TeamSummary[] = [];
	let selectedTeamId = '';
	let teamsError: string | null = null;
	let detailRequest = 0;
	let catalogRequest = 0;
	let installationConfirmation: {
		detail: CommunitySkillDetail;
		target: 'team' | 'user';
		team?: TeamSummary;
	} | null = null;
	$: selectedTeam = teams.find((team) => team.id === selectedTeamId);

	$: visibleItems = catalog ? filterCatalog(catalog.items, query) : [];
	$: emptyMessage = catalogEmptyMessage(catalog, visibleItems.length, query);

	onMount(() => {
		void initialize();
	});

	async function initialize(): Promise<void> {
		try {
			teams = await teamsApi.listMyTeams('admin');
		} catch (err) {
			teamsError = err instanceof Error ? err.message : 'Could not load your teams.';
		}
		await load();
	}

	async function changeTeam(event: Event): Promise<void> {
		selectedTeamId = (event.currentTarget as HTMLSelectElement).value;
		closeDetail();
		actionError = null;
		actionSuccess = null;
		catalog = null;
		await load();
	}

	async function load(): Promise<void> {
		const request = ++catalogRequest;
		loading = true;
		listError = null;
		try {
			const response = await communitySkillsApi.listCommunitySkills(selectedTeamId || undefined);
			if (request !== catalogRequest) return;
			catalog = response;
		} catch (err) {
			if (request !== catalogRequest) return;
			if (err instanceof LQAIApiError && err.status === 403) {
				listError = 'You need admin access to view the community skill catalog.';
			} else {
				listError = err instanceof Error ? err.message : String(err);
			}
		} finally {
			if (request === catalogRequest) loading = false;
		}
	}

	async function openDetail(slug: string): Promise<void> {
		installationConfirmation = null;
		const request = ++detailRequest;
		detail = null;
		detailLoadingSlug = slug;
		detailError = null;
		actionError = null;
		actionSuccess = null;
		try {
			const response = await communitySkillsApi.getCommunitySkill(
				slug,
				selectedTeamId || undefined
			);
			if (request !== detailRequest) return;
			detail = response;
		} catch (err) {
			if (request !== detailRequest) return;
			detail = null;
			detailError = err instanceof Error ? err.message : String(err);
		} finally {
			if (request === detailRequest) detailLoadingSlug = null;
		}
	}

	function closeDetail(): void {
		installationConfirmation = null;
		detailRequest++;
		detailLoadingSlug = null;
		detail = null;
		detailError = null;
	}

	function requestInstallation(d: CommunitySkillDetail, target: 'team' | 'user'): void {
		// Only ever asks (admin/gates.ts); the install waits for the confirmation step.
		const request = installationRequest(d, target, selectedTeam);
		if (!request) return;
		installationConfirmation = request;
	}

	async function install(
		d: CommunitySkillDetail,
		target: 'team' | 'user',
		team?: TeamSummary
	): Promise<void> {
		if (target === 'team' && !team) return;
		pendingInstallSlug = d.slug;
		actionError = null;
		actionSuccess = null;
		try {
			await communitySkillsApi.installCommunitySkill(d.slug, d.provenance.review_hash, team?.id);
			actionSuccess =
				`Installed "${d.title}" ${team ? `for team "${team.name}". All members can now use it.` : 'for yourself.'} ` +
				`The installed version stays fixed until explicitly updated.`;
			closeDetail();
			await load();
		} catch (err) {
			actionError = err instanceof Error ? err.message : String(err);
			if (err instanceof LQAIApiError && err.status === 409) closeDetail();
		} finally {
			pendingInstallSlug = null;
		}
	}

	// The page title in the shell header (interface-redesign S2-2).
	usePageShell({ title: 'Community skills' });
</script>

<div class="community-skills-page">
	<header class="page-header">
		<p class="page-intro">
			Review a community skill, then install a fixed version for a team or yourself. Team members
			can use shared skills; team admins manage them. Source declarations are shown separately from
			your approval to distribute.
		</p>
		{#if catalog}
			<p class="source-line">
				Source: {catalog.source.repository ?? 'Unknown repository'} · Revision:
				<code>{shortSha(catalog.source.sha)}</code>
			</p>
		{/if}
	</header>
	<label for="receiving-team">Receiving team</label>
	<select
		id="receiving-team"
		value={selectedTeamId}
		on:change={changeTeam}
		disabled={pendingInstallSlug !== null || installationConfirmation !== null}
	>
		<option value="">Select a team</option>
		{#each teams as team}<option value={team.id}>{team.name}</option>{/each}
	</select>
	{#if teamsError}<p role="alert">{teamsError}</p>{:else if teams.length === 0}
		<p>
			You need a team-admin membership to distribute skills. You can still install for yourself.
		</p>
	{/if}

	{#if listError}
		<div class="error-banner" role="alert">{listError}</div>
	{/if}
	{#if actionError}
		<div class="error-banner" role="alert">{actionError}</div>
	{/if}
	{#if actionSuccess}
		<div class="success-banner" role="status">{actionSuccess}</div>
	{/if}

	{#if catalog && catalog.load_errors.length > 0}
		<div class="warn-banner" role="alert">
			<LqToneIcon tone="warning" />
			<strong
				>{catalog.load_errors.length} catalog entr{catalog.load_errors.length === 1 ? 'y' : 'ies'} failed
				to parse and cannot be installed:</strong
			>
			<ul class="load-error-list">
				{#each catalog.load_errors as err}
					<li><code>{err}</code></li>
				{/each}
			</ul>
		</div>
	{/if}

	{#if loading && catalog === null}
		<p class="loading">Loading community catalog…</p>
	{/if}

	{#if catalog}
		<div class="search-row">
			<input
				type="search"
				class="search-input"
				placeholder="Search by slug, title, description, or tag…"
				aria-label="Search community skills"
				bind:value={query}
			/>
		</div>

		{#if emptyMessage}
			<p class="empty-state">{emptyMessage}</p>
		{/if}

		{#if visibleItems.length > 0}
			<table class="catalog-table">
				<thead>
					<tr>
						<th>Skill</th>
						<th>Version</th>
						<th>Tags</th>
						<th>Attestation</th>
						<th class="catalog-table-actions">Actions</th>
					</tr>
				</thead>
				<tbody>
					{#each visibleItems as item (item.slug)}
						<tr>
							<td>
								<div class="skill-title">
									{item.title}
									{#if item.installed}
										<span class="installed-badge"
											>{selectedTeam ? 'Installed for team' : 'Installed for myself'}</span
										>
									{/if}
								</div>
								<div class="skill-slug"><code>{item.slug}</code></div>
								<div class="skill-description">{item.description}</div>
							</td>
							<td><code>{item.version}</code></td>
							<td>
								{#each item.tags as tag}
									<span class="tag-chip">{tag}</span>
								{/each}
							</td>
							<td class="attestation-cell" class:attestation-none={!item.attested_by}>
								{attestationLabel(item.attested_by)}
							</td>
							<td class="catalog-table-actions">
								<button
									type="button"
									class="action-button"
									on:click={() => openDetail(item.slug)}
									disabled={detailLoadingSlug === item.slug}
								>
									{detailLoadingSlug === item.slug ? 'Loading…' : 'Review'}
								</button>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		{/if}
	{/if}

	{#if detailError}
		<div class="error-banner" role="alert">{detailError}</div>
	{/if}

	{#if detail}
		<section class="detail-panel" aria-label="Community skill detail">
			<div class="detail-head">
				<div>
					<h2 class="detail-title">
						{detail.title}
						{#if detail.installed}
							<span class="installed-badge"
								>{selectedTeam ? 'Installed for team' : 'Installed for myself'}</span
							>
						{/if}
					</h2>
					<p class="detail-meta">
						<code>{detail.slug}</code> · v{detail.version}
						{#if detail.author}
							· by {detail.author}{/if}
						{#if detail.jurisdiction}
							· jurisdiction: {detail.jurisdiction}{/if}
					</p>
					<p class="detail-meta" class:attestation-none={!detail.attested_by}>
						{attestationLabel(detail.attested_by)}
					</p>
					<p class="detail-meta">Install provenance: <code>{detail.install_ref}</code></p>
					<p class="detail-meta">License: {detail.license ?? 'Not declared'}</p>
					<p class="detail-meta">
						Content fingerprint: <code>{detail.provenance.content_hash}</code>
					</p>
					<p class="detail-meta">
						The source revision identifies a checkout or declared snapshot; it does not verify these
						contents.
					</p>
				</div>
				<div class="detail-actions">
					<button
						type="button"
						class="install-button"
						on:click={() => detail && requestInstallation(detail, 'team')}
						disabled={installButtonState(detail, pendingInstallSlug, 'team', !!selectedTeam)
							.disabled}
					>
						{installButtonState(detail, pendingInstallSlug, 'team', !!selectedTeam).label}
					</button>
					<button
						type="button"
						class="action-button"
						on:click={() => detail && requestInstallation(detail, 'user')}
						disabled={installButtonState(detail, pendingInstallSlug).disabled}
					>
						{installButtonState(detail, pendingInstallSlug).label}
					</button>
					<button type="button" class="action-button" on:click={closeDetail}>Close</button>
				</div>
			</div>

			<h3 class="detail-section-title">SKILL.md frontmatter</h3>
			<pre class="skill-source">{detail.content_yaml}</pre>

			<h3 class="detail-section-title">SKILL.md body</h3>
			<pre class="skill-source">{detail.content_md}</pre>
		</section>
	{/if}
	{#if installationConfirmation}
		<section class="detail-panel" aria-label="Confirm community skill installation">
			<h2 class="detail-title">Confirm installation</h2>
			<p class="confirmation-copy">
				{installConfirmMessage(
					installationConfirmation.detail,
					installationConfirmation.team?.name
				)}
			</p>
			<button
				type="button"
				class="install-button"
				disabled={pendingInstallSlug !== null}
				on:click={() =>
					installationConfirmation &&
					install(
						installationConfirmation.detail,
						installationConfirmation.target,
						installationConfirmation.team
					)}
			>
				{pendingInstallSlug
					? 'Installing…'
					: installationConfirmation.target === 'team'
						? 'Confirm install for team'
						: 'Confirm install for myself'}
			</button>
			<button
				type="button"
				class="action-button"
				disabled={pendingInstallSlug !== null}
				on:click={() => (installationConfirmation = null)}>Cancel</button
			>
		</section>
	{/if}
</div>

<style>
	.confirmation-copy {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.community-skills-page {
		padding: var(--lq-space-5);
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-4);
	}

	.page-header {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-2);
	}

	.page-intro {
		color: var(--lq-text-secondary);
		max-width: 60rem;
		font-size: 14px;
		line-height: 1.5;
	}

	.source-line {
		color: var(--lq-text-secondary);
		font-size: 13px;
	}

	.error-banner {
		padding: var(--lq-space-3) var(--lq-space-4);
		background: var(--lq-error-bg);
		color: var(--lq-error-text);
		border-radius: var(--lq-radius-input);
		border: 1px solid var(--lq-error-border);
	}

	.warn-banner {
		padding: var(--lq-space-3) var(--lq-space-4);
		background: var(--lq-warning-bg);
		color: var(--lq-warning-text);
		border-radius: var(--lq-radius-input);
		border: 1px solid var(--lq-warning-border);
		font-size: 13px;
	}

	.load-error-list {
		margin: var(--lq-space-2) 0 0;
		padding-left: var(--lq-space-4);
	}

	.success-banner {
		padding: var(--lq-space-3) var(--lq-space-4);
		background: var(--lq-success-bg);
		color: var(--lq-success-text);
		border-radius: var(--lq-radius-input);
		border: 1px solid var(--lq-success-border);
	}

	.loading {
		color: var(--lq-text-secondary);
		padding: var(--lq-space-3);
	}

	.search-row {
		display: flex;
	}

	.search-input {
		flex: 1;
		max-width: 32rem;
		padding: var(--lq-space-2) var(--lq-space-3);
		border: 1px solid var(--lq-border-strong);
		border-radius: var(--lq-radius-input);
		background: var(--lq-bg);
		font-size: 14px;
	}

	.empty-state {
		color: var(--lq-text-secondary);
		font-style: italic;
		margin: 0;
	}

	.catalog-table {
		width: 100%;
		border-collapse: collapse;
		font-size: 14px;
	}

	.catalog-table th,
	.catalog-table td {
		text-align: left;
		padding: var(--lq-space-2) var(--lq-space-3);
		border-bottom: 1px solid var(--lq-border);
		vertical-align: top;
	}

	.catalog-table th {
		font-weight: 600;
		color: var(--lq-text-secondary);
		font-size: 12px;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.catalog-table-actions {
		text-align: right;
		width: 1px;
		white-space: nowrap;
	}

	.skill-title {
		font-weight: 600;
		display: flex;
		align-items: center;
		gap: var(--lq-space-2);
	}

	.skill-slug {
		font-size: 12px;
		color: var(--lq-text-secondary);
	}

	.skill-description {
		font-size: 13px;
		color: var(--lq-text-secondary);
		max-width: 36rem;
	}

	.tag-chip {
		display: inline-block;
		padding: 1px var(--lq-space-2);
		margin: 1px;
		border-radius: var(--lq-radius-pill);
		border: 1px solid var(--lq-border);
		font-size: 12px;
		color: var(--lq-text-secondary);
	}

	.attestation-cell {
		font-size: 13px;
		max-width: 16rem;
	}

	.attestation-none {
		color: var(--lq-text-secondary);
		font-style: italic;
	}

	.installed-badge {
		display: inline-block;
		padding: 1px var(--lq-space-2);
		border-radius: var(--lq-radius-pill);
		background: var(--lq-success-bg);
		color: var(--lq-success-text);
		border: 1px solid var(--lq-success-border);
		font-size: 11px;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.action-button {
		padding: var(--lq-space-1) var(--lq-space-3);
		border-radius: var(--lq-radius-pill);
		font-size: 13px;
		cursor: pointer;
		border: 1px solid var(--lq-border);
		background: transparent;
		color: var(--lq-text);
	}

	.action-button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.install-button {
		padding: var(--lq-space-2) var(--lq-space-4);
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		border: none;
		border-radius: var(--lq-radius-pill);
		font-size: 14px;
		font-weight: 500;
		cursor: pointer;
	}

	.install-button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.detail-panel {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-3);
		padding: var(--lq-space-4);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		background: var(--lq-surface);
	}

	.detail-head {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: var(--lq-space-4);
		flex-wrap: wrap;
	}

	.detail-title {
		margin: 0;
		font-size: 18px;
		font-weight: 600;
		display: flex;
		align-items: center;
		gap: var(--lq-space-2);
	}

	.detail-meta {
		margin: var(--lq-space-1) 0 0;
		font-size: 13px;
		color: var(--lq-text-secondary);
	}

	.detail-actions {
		display: flex;
		gap: var(--lq-space-2);
		align-items: center;
	}

	.detail-section-title {
		margin: var(--lq-space-2) 0 0;
		font-size: 14px;
		font-weight: 600;
	}

	.skill-source {
		margin: 0;
		padding: var(--lq-space-3);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-input);
		background: var(--lq-bg);
		font-size: 12.5px;
		line-height: 1.5;
		white-space: pre-wrap;
		word-break: break-word;
		max-height: 32rem;
		overflow: auto;
	}
</style>

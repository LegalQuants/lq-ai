<script lang="ts">
	import LqToneIcon from '$lib/lq-ai/components/shared/LqToneIcon.svelte';
	import { IconGitFork } from '@tabler/icons-svelte';
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { skillsApi } from '$lib/lq-ai/api';
	import type { Skill } from '$lib/lq-ai/types';
	import { toolUsageNote } from '$lib/lq-ai/skills/toolUsageNote';
	import { columnsFromContentYaml, normalizeFormat } from '$lib/lq-ai/skills/builtinsBrowser';
	import SkillDetailTabs from '$lib/lq-ai/components/SkillDetailTabs.svelte';
	import SkillSourceView from '$lib/lq-ai/components/SkillSourceView.svelte';
	import SkillTryItTab from '$lib/lq-ai/components/SkillTryItTab.svelte';
	import SkillVersionsTab from '$lib/lq-ai/components/SkillVersionsTab.svelte';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import { usePageShell } from '$lib/lq-ai/rightSidebar';
	import { customiseBreadcrumb } from '$lib/lq-ai/nav';

	type Tab = 'use' | 'source' | 'try' | 'versions';
	const VALID: Tab[] = ['use', 'source', 'try', 'versions'];

	let skill: Skill | null = null;
	let error: string | null = null;

	$: skillName = $page.params.id;
	// Wave D.2 Task 6.4 — drive activeTab from ?tab= so deep links land on
	// the right tab and back/forward navigation walks the tab history.
	$: activeTab = (
		VALID.includes($page.url.searchParams.get('tab') as Tab)
			? ($page.url.searchParams.get('tab') as Tab)
			: 'use'
	) as Tab;
	// C5 (PR6d) — derive tool-usage note reactively; never blocks UI.
	$: usageNote = toolUsageNote(skill?.tool_usage, skill?.unavailable_tool_usage);
	// DE-298 — table-mode skills surface their column spec (parsed from
	// the frontmatter, where both built-ins and user rows carry it) plus
	// a CTA into the Tabular Review wizard with this skill preselected.
	$: isTableSkill = skill !== null && normalizeFormat(skill.output_format) === 'table';
	$: tableColumns = isTableSkill && skill ? columnsFromContentYaml(skill.content_yaml) : null;

	onMount(async () => {
		if (!skillName) return;
		try {
			skill = await skillsApi.getSkill(skillName);
		} catch (e) {
			error = e instanceof Error ? e.message : 'Failed to load skill';
		}
	});

	function setTab(t: Tab): void {
		const url = new URL($page.url);
		url.searchParams.set('tab', t);
		// keepFocus preserves the focused tab button across the navigation;
		// replaceState:false adds a history entry so back/forward walks tabs.
		void goto(url.pathname + url.search, { keepFocus: true, replaceState: false });
	}

	// The page title in the shell header, under "Customise / <area>" (S2-2, P2.4a).
	const pageShell = usePageShell();
	$: pageShell.header({
		title: skill ? (skill.title ?? skill.name) : 'Skill',
		breadcrumb: customiseBreadcrumb('skills')
	});
</script>

<main style="padding: var(--lq-space-6); max-width: 1100px; margin: 0 auto;">
	{#if error}
		<LqText as="p" size="14" tone="danger">Couldn't load skill: {error}</LqText>
	{:else if skill}
		<header
			style="display: flex; justify-content: space-between; align-items: baseline; margin-bottom: var(--lq-space-4);"
		>
			<div>
				<LqText as="p" size="12" tone="tertiary" style="margin-top: var(--lq-space-1);">
					{skill.name}{skill.version ? ` · v${skill.version}` : ''}
				</LqText>
			</div>
			<div style="display: flex; gap: 8px;">
				{#if isTableSkill}
					<a
						href={`/lq-ai/tabular/new?skill=${encodeURIComponent(skill.name)}`}
						class="lq-btn-primary"
						data-testid="lq-ai-skill-use-in-tabular"
					>Use in Tabular Review</a>
				{/if}
				<a
					href={`/lq-ai/skills/new?fork=${encodeURIComponent(skill.name)}`}
					class="lq-btn-ghost"
					data-testid="lq-ai-skill-fork-link"
					aria-label={`Fork ${skill.title ?? skill.name} as my own`}
				><IconGitFork size={14} stroke={1.75} aria-hidden="true" /> Fork as my own</a>
				{#if skill.scope !== 'builtin' && skill.id}
					<a href={`/lq-ai/skills/${encodeURIComponent(skill.id)}/edit`} class="lq-btn-primary"
						>Edit</a
					>
				{/if}
			</div>
		</header>

		<SkillDetailTabs {activeTab} onTabChange={setTab} />

		<div style="margin-top: var(--lq-space-4);">
			{#if activeTab === 'use'}
				<LqText as="article" size="14" tone="primary" style="white-space: pre-wrap;">
					{skill.description ?? '(no description)'}
				</LqText>
				{#if isTableSkill && tableColumns && tableColumns.length > 0}
					<!-- DE-298 — read-only column spec for table-mode skills. -->
					<section class="lq-columns" data-testid="lq-ai-skill-columns">
						<h2 class="lq-columns-title">Columns ({tableColumns.length})</h2>
						<p class="lq-columns-hint">
							Each column runs as a per-document extraction query in a Tabular
							Review — one grid cell per document per column.
						</p>
						<dl class="lq-columns-list">
							{#each tableColumns as col}
								<div class="lq-columns-row" data-testid="lq-ai-skill-column">
									<dt>
										{col.name}
										{#if col.ensemble_verification !== null}
											<span class="lq-columns-flag">
												ensemble: {col.ensemble_verification ? 'on' : 'off'}
											</span>
										{/if}
										{#if col.minimum_inference_tier !== null}
											<span class="lq-columns-flag">tier ≤ {col.minimum_inference_tier}</span>
										{/if}
									</dt>
									<dd>{col.query}</dd>
								</div>
							{/each}
						</dl>
					</section>
				{/if}
				{#if usageNote.uses.length > 0}
					<div class="lq-tool-usage" data-testid="skill-tool-usage">
						<span class="lq-tool-usage-label">Uses:</span>
						{usageNote.uses.join(', ')}
						{#if usageNote.warning}
							<p class="lq-tool-usage-warning" data-testid="skill-tool-usage-warning">
								<LqToneIcon tone="warning" />
								{usageNote.warning}
							</p>
						{/if}
					</div>
				{/if}
			{:else if activeTab === 'source'}
				<SkillSourceView
					slug={skill.name}
					contentMd={skill.content_md}
					contentYaml={skill.content_yaml}
					scriptFiles={skill.script_files ?? []}
					referenceFiles={skill.reference_files ?? []}
					onDemandFiles={skill.on_demand_files ?? []}
					referenceReadEnabled={skill.reference_read_enabled}
				/>
			{:else if activeTab === 'try'}
				<SkillTryItTab skillSlug={skill.name} />
			{:else if activeTab === 'versions'}
				<SkillVersionsTab {skill} />
			{/if}
		</div>
	{:else}
		<LqText as="p" size="14" tone="secondary">Loading skill…</LqText>
	{/if}
</main>

<style>
	.lq-btn-primary {
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		border: 0;
		border-radius: var(--lq-radius-pill);
		padding: 8px 16px;
		font-size: 14px;
		font-weight: 500;
		cursor: pointer;
		text-decoration: none;
		display: inline-flex;
		align-items: center;
	}
	.lq-btn-primary:hover {
		opacity: 0.9;
	}
	.lq-btn-ghost {
		background: transparent;
		color: var(--lq-text);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		padding: 8px 16px;
		font-size: 14px;
		font-weight: 500;
		text-decoration: none;
		display: inline-flex;
		align-items: center;
	}
	.lq-btn-ghost:hover {
		background: var(--lq-accent-soft);
	}
	/* DE-298 — read-only column spec */
	.lq-columns {
		margin-top: var(--lq-space-4);
		padding: var(--lq-space-4);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		background: var(--lq-surface);
	}
	.lq-columns-title {
		margin: 0;
		font-size: 15px;
		font-weight: 600;
	}
	.lq-columns-hint {
		margin: var(--lq-space-1) 0 0;
		font-size: 13px;
		color: var(--lq-text-secondary);
	}
	.lq-columns-list {
		margin: var(--lq-space-3) 0 0;
	}
	.lq-columns-row {
		padding: var(--lq-space-2) 0;
		border-top: 1px solid var(--lq-border);
	}
	.lq-columns-row dt {
		font-weight: 600;
		font-size: 14px;
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.lq-columns-row dd {
		margin: var(--lq-space-1) 0 0;
		font-size: 13px;
		color: var(--lq-text-secondary);
		white-space: pre-wrap;
	}
	.lq-columns-flag {
		font-size: 11px;
		font-weight: 500;
		padding: 1px 8px;
		border-radius: var(--lq-radius-pill);
		border: 1px solid var(--lq-border);
		color: var(--lq-text-secondary);
	}

	/* C5 (PR6d) — tool-usage metadata row */
	.lq-tool-usage {
		margin-top: var(--lq-space-3);
		font-size: 13px;
		color: var(--lq-text-secondary);
	}
	.lq-tool-usage-label {
		font-weight: 500;
		color: var(--lq-text-primary);
	}
	.lq-tool-usage-warning {
		margin-top: var(--lq-space-2);
		padding: 6px 10px;
		border-radius: var(--lq-radius-input);
		background: var(--lq-warning-soft);
		border: 1px solid var(--lq-warning-border);
		color: var(--lq-warning-text);
		font-size: 13px;
	}
</style>

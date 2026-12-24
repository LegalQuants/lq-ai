<script lang="ts">
	/**
	 * A skill's page (board #10; C47; interface-redesign P2.4b): the title,
	 * "slug · version · scope" and the attribution line, then the tab row:
	 * Instructions (the SKILL.md rendered as a document), Versions and View
	 * source, with a ⋯ menu holding Try it and Fork as my own. "Use in Tabular
	 * Review" and Edit, which the board does not draw, stay beside the menu.
	 */
	import LqToneIcon from '$lib/lq-ai/components/shared/LqToneIcon.svelte';
	import LqRowMenu from '$lib/lq-ai/components/shared/LqRowMenu.svelte';
	import type { LqRowMenuItem } from '$lib/lq-ai/components/shared/types';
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
	import { renderSkillInstructions } from '$lib/lq-ai/skills/skillMarkdown';
	import {
		skillAttribution,
		skillPageSubtitle,
		skillTabFromParam,
		skillTabs,
		type SkillTab
	} from '$lib/lq-ai/skills/skillPage';
	import { customiseBreadcrumb } from '$lib/lq-ai/nav';

	let skill: Skill | null = null;
	let error: string | null = null;

	$: skillName = $page.params.id;
	// Wave D.2 Task 6.4 — drive activeTab from ?tab= so deep links land on
	// the right tab and back/forward navigation walks the tab history. The
	// old ?tab=use lands on Instructions.
	$: activeTab = skillTabFromParam($page.url.searchParams.get('tab'));
	$: tabs = skillTabs(activeTab);
	$: attribution = skill ? skillAttribution(skill) : '';
	$: instructionsHtml = skill ? renderSkillInstructions(skill.content_md, skill.title ?? skill.name) : '';
	$: menuItems = skill
		? ([
				{ id: 'try', label: 'Try it', onSelect: () => setTab('try') },
				{
					id: 'fork',
					label: 'Fork as my own',
					onSelect: () =>
						void goto(`/lq-ai/skills/new?fork=${encodeURIComponent(skill?.name ?? '')}`)
				}
			] satisfies LqRowMenuItem[])
		: [];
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

	function setTab(t: SkillTab): void {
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

<div class="lq-skill-page">
	{#if error}
		<LqText as="p" size="14" tone="danger">Couldn't load skill: {error}</LqText>
	{:else if skill}
		<div class="lq-skill-head">
			<!-- The header's h1 is the name; this is the board's large title. -->
			<p class="lq-skill-title" aria-hidden="true">{skill.title ?? skill.name}</p>
			<LqText as="p" size="13" tone="tertiary" data-testid="lq-ai-skill-subtitle"
				>{skillPageSubtitle(skill)}</LqText
			>
		</div>

		<SkillDetailTabs {tabs} {activeTab} onTabChange={setTab}>
			{#if isTableSkill}
				<a
					href={`/lq-ai/tabular/new?skill=${encodeURIComponent(skill.name)}`}
					class="lq-btn-primary"
					data-testid="lq-ai-skill-use-in-tabular">Use in Tabular Review</a
				>
			{/if}
			{#if skill.scope !== 'builtin' && skill.id}
				<a
					href={`/lq-ai/skills/${encodeURIComponent(skill.id)}/edit`}
					class="lq-btn-ghost"
					data-testid="lq-ai-skill-edit-link">Edit</a
				>
			{/if}
			<LqRowMenu
				rowId={skill.id ?? skill.name}
				subject={skill.title ?? skill.name}
				variant="outline"
				items={menuItems}
				data-testid="lq-ai-skill-actions-menu"
			/>
		</SkillDetailTabs>

		{#if attribution}
			<LqText as="p" size="12.5" tone="tertiary" data-testid="lq-ai-skill-attribution"
				>{attribution}</LqText
			>
		{/if}

		<div>
			{#if activeTab === 'instructions'}
				{#if skill.description}
					<LqText as="p" size="14" tone="secondary" leading="relaxed" class="lq-skill-lede"
						>{skill.description}</LqText
					>
				{/if}
				<!-- The SKILL.md body, sanitised and its headings moved down a level by renderSkillInstructions (D-01). -->
				<article class="lq-skill-doc" data-testid="lq-ai-skill-instructions">
					{@html instructionsHtml}
				</article>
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
</div>

<style>
	/* #10: one centred 760 px column. */
	.lq-skill-page {
		width: 760px;
		max-width: 100%;
		box-sizing: border-box;
		margin: 0 auto;
		padding: 28px var(--lq-space-6) var(--lq-space-6);
		display: flex;
		flex-direction: column;
		gap: 20px;
		min-width: 0;
	}
	.lq-skill-head {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}
	.lq-skill-title {
		margin: 0;
		font-size: 26px;
		font-weight: 700;
		letter-spacing: -0.02em;
		color: var(--lq-text);
		overflow-wrap: anywhere;
	}
	.lq-skill-page :global(.lq-skill-lede) {
		margin: 0 0 var(--lq-space-4);
	}
	/* The SKILL.md as a readable document (#10). */
	.lq-skill-doc {
		font-size: 15px;
		line-height: 1.65;
		color: var(--lq-text);
		overflow-wrap: anywhere;
	}
	/* The document's headings arrive one level down (renderSkillInstructions):
	   the file's "#" is an h2 here, "##" an h3, and so on. */
	.lq-skill-doc :global(h2),
	.lq-skill-doc :global(h3),
	.lq-skill-doc :global(h4),
	.lq-skill-doc :global(h5),
	.lq-skill-doc :global(h6) {
		margin: 22px 0 8px;
		font-weight: 700;
		letter-spacing: -0.01em;
		line-height: 1.3;
	}
	.lq-skill-doc :global(h2) {
		font-size: 20px;
	}
	.lq-skill-doc :global(h3) {
		font-size: 19px;
	}
	.lq-skill-doc :global(h4) {
		font-size: 16px;
	}
	.lq-skill-doc :global(h5),
	.lq-skill-doc :global(h6) {
		font-size: 15px;
	}
	.lq-skill-doc :global(p),
	.lq-skill-doc :global(ul),
	.lq-skill-doc :global(ol),
	.lq-skill-doc :global(blockquote),
	.lq-skill-doc :global(pre) {
		margin: 0 0 14px;
	}
	.lq-skill-doc :global(ul),
	.lq-skill-doc :global(ol) {
		padding-left: 22px;
	}
	.lq-skill-doc :global(ul) {
		list-style: disc;
	}
	.lq-skill-doc :global(ol) {
		list-style: decimal;
	}
	.lq-skill-doc :global(li) {
		margin-bottom: 6px;
	}
	.lq-skill-doc :global(blockquote) {
		padding: 4px 0 4px 16px;
		border-left: 3px solid var(--lq-border);
		color: var(--lq-text-secondary);
	}
	.lq-skill-doc :global(code) {
		font-family: var(--lq-font-mono);
		font-size: 0.9em;
	}
	.lq-skill-doc :global(pre) {
		overflow-x: auto;
		padding: var(--lq-space-3);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-input);
		background: var(--lq-inset);
	}
	.lq-skill-doc :global(a) {
		color: var(--lq-text);
		text-decoration: underline;
	}
	.lq-skill-doc :global(table) {
		display: block;
		max-width: 100%;
		overflow-x: auto;
		border-collapse: collapse;
		margin: 0 0 14px;
	}
	.lq-skill-doc :global(th),
	.lq-skill-doc :global(td) {
		padding: 6px 10px;
		border: 1px solid var(--lq-border);
		text-align: left;
	}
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

<script lang="ts">
	/**
	 * /lq-ai/skills — the Skills list under Customise (board #09; C44–C46;
	 * interface-redesign P2.4b). One list of every skill the caller can see
	 * here: the built-ins and the skills they can edit (their personal skills,
	 * plus team skills for any team where they are an admin; members read team
	 * skills in the chat picker, not here). A skill at the same slug as a
	 * built-in shadows the built-in for the relevant scope (ADR 0012, resolver
	 * user > team > built-in); the list marks both sides.
	 *
	 * Search, Type, Tag, Format, Used in and Sort filter the loaded list on the
	 * client: nothing is filtered on the server. Format and Sort keep their
	 * `?format=` and `?sort=` URL parameters (DE-298). Selecting a skill shows
	 * it in the right sidebar (`usePageShell().select`), where its ⋯ menu
	 * holds Fork, Edit and Archive; Archive confirms in the menu and makes the
	 * same `DELETE /user-skills/{id}` call as before.
	 */
	import { onDestroy, onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';

	import { userSkillsApi, skillsApi, teamsApi, projectsApi } from '$lib/lq-ai/api';
	import { LQAIApiError } from '$lib/lq-ai/api/client';
	import type { SkillSummary, TeamSummary, UserSkill } from '$lib/lq-ai/types';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import LqTable from '$lib/lq-ai/components/shared/LqTable';
	import LqSearchRow from '$lib/lq-ai/components/shared/LqSearchRow.svelte';
	import LqFilterRow from '$lib/lq-ai/components/shared/LqFilterRow.svelte';
	import LqFilterSelect from '$lib/lq-ai/components/shared/LqFilterSelect.svelte';
	import LqPillCell from '$lib/lq-ai/components/shared/LqPillCell.svelte';
	import LqPill from '$lib/lq-ai/components/shared/LqPill.svelte';
	import LqListCount from '$lib/lq-ai/components/shared/LqListCount.svelte';
	import type { LqRowMenuItem } from '$lib/lq-ai/components/shared/types';
	import SkillDetailsPanel from '$lib/lq-ai/components/SkillDetailsPanel.svelte';
	import { IconPlus } from '@tabler/icons-svelte';
	import {
		focusRightSidebar,
		rightSidebarLocation,
		rightSidebarSelected,
		usePageShell
	} from '$lib/lq-ai/rightSidebar';
	import {
		FORMAT_ALL,
		formatChips,
		formatFilterFromParam,
		sortFromParam,
		sortSkillRows,
		type SkillSort
	} from '$lib/lq-ai/skills/builtinsBrowser';
	import {
		TAG_ANY,
		TYPE_ALL,
		TYPE_BUILTIN,
		TYPE_MINE,
		USED_IN_ANY,
		archiveConfirmTitle,
		buildSkillRows,
		filterSkillRows,
		formatLabel,
		mattersBySlug,
		scopeLabel,
		skillForkHref,
		skillMenuActions,
		tagOptions,
		usedInOptions,
		type SkillListRow,
		type SkillMatter
	} from '$lib/lq-ai/skills/skillsList';

	let mine: UserSkill[] = [];
	let builtins: SkillSummary[] = [];
	let activeScopes = new Map<string, string>();
	let activeTeam: { slug: string; id: string } | null = null;
	let recentSlugs: string[] = [];
	let teamNamesById = new Map<string, string>();
	/** Matters per slug; null when the matters could not be loaded (Used in hidden). */
	let matters: Map<string, SkillMatter[]> | null = null;
	/** True until the first load settles; a refresh keeps the list on screen. */
	let firstLoad = true;
	let listError: string | null = null;
	let actionError: string | null = null;

	let query = '';
	let typeFilter = TYPE_ALL;
	let tagFilter = TAG_ANY;
	let usedInFilter = USED_IN_ANY;
	let searchInput: HTMLInputElement | null = null;

	/**
	 * Load the list. `withMatters` also reloads the matters for "Used in":
	 * true on the first load; an archive changes no matter's attachments,
	 * so the reload after one keeps the matters it has.
	 */
	async function load(withMatters = true): Promise<void> {
		listError = null;
		try {
			const [mineList, builtinList, myTeams, activeSkills, recents, projects] = await Promise.all([
				userSkillsApi.listUserSkills('all'),
				skillsApi.listSkills('builtin'),
				teamsApi.listMyTeams(),
				skillsApi.listSkills(),
				// Use actual per-user usage ranks; a failed lookup falls back to A–Z.
				skillsApi
					.listRecentlyUsedSkills()
					.then((skills) => skills.map((skill) => skill.name))
					.catch((e) => {
						console.warn('user-skills: recents load failed', e instanceof LQAIApiError ? e.status : 'network');
						return [] as string[];
					}),
				// "Used in" only; a failed lookup hides it rather than failing the list.
				withMatters
					? projectsApi.listProjects().catch((e) => {
							console.warn('user-skills: matters load failed', e instanceof LQAIApiError ? e.status : 'network');
							return null;
						})
					: Promise.resolve(undefined)
			]);
			mine = mineList;
			builtins = builtinList;
			activeScopes = new Map(activeSkills.map((s) => [s.name, s.scope]));
			recentSlugs = recents;
			teamNamesById = new Map((myTeams as TeamSummary[]).map((t) => [t.id, t.name]));
			if (withMatters) matters = Array.isArray(projects) ? mattersBySlug(projects) : null;
		} catch (e) {
			console.error('user-skills: load failed', e instanceof LQAIApiError ? e.status : 'network');
			listError =
				e instanceof LQAIApiError
					? e.message
					: e instanceof Error
						? e.message
						: 'Failed to load your skills.';
		} finally {
			firstLoad = false;
		}
	}

	$: rows = buildSkillRows(builtins, mine, activeScopes, teamNamesById, activeTeam);

	// DE-298 — the output format and the sort stay in the URL (?format= /
	// ?sort=) so a filtered view survives refresh and is deep-linkable.
	$: formats = formatChips(rows.map((r) => r.format));
	$: activeFormat = formatFilterFromParam($page.url.searchParams.get('format'), formats);
	$: activeSort = sortFromParam($page.url.searchParams.get('sort'));

	$: visibleRows = sortSkillRows(
		filterSkillRows(
			rows,
			{
				query,
				type: typeFilter,
				tag: tagFilter,
				format: activeFormat,
				usedIn: matters ? usedInFilter : USED_IN_ANY
			},
			matters ?? new Map()
		),
		activeSort,
		recentSlugs,
		(r) => r.slug,
		(r) => r.title
	);
	$: filtered = visibleRows.length !== rows.length;

	const typeOptions = [
		{ value: TYPE_ALL, label: 'All' },
		{ value: TYPE_BUILTIN, label: 'Built-in' },
		{ value: TYPE_MINE, label: 'Mine' }
	];
	$: formatOptions = formats.map((f) => ({ value: f, label: formatLabel(f) }));
	const sortOptions = [
		{ value: 'recent', label: 'Recently used' },
		{ value: 'name', label: 'A–Z' }
	];

	function setParam(key: string, value: string | null): void {
		const url = new URL($page.url);
		if (value === null) {
			url.searchParams.delete(key);
		} else {
			url.searchParams.set(key, value);
		}
		// replaceState: filter/sort tweaks shouldn't pollute history (the
		// detail page's tabs replace their entry too).
		void goto(url.pathname + url.search, {
			replaceState: true,
			keepFocus: true,
			noScroll: true
		});
	}

	function setFormat(f: string): void {
		if (f === activeFormat) return;
		setParam('format', f === FORMAT_ALL ? null : f);
	}

	function setSort(s: string): void {
		const next: SkillSort = s === 'name' ? 'name' : 'recent';
		if (next === activeSort) return;
		setParam('sort', next === 'recent' ? null : next);
	}

	// ── Selection (the right sidebar) ──────────────────────────────────────
	const pageShell = usePageShell();
	$: location = rightSidebarLocation($page.url.pathname, $page.url.search);
	// What the sidebar shows, read back from the shell: closing the sidebar or
	// changing ?format= / ?sort= drops the selection without telling the page.
	$: selectedKey =
		$rightSidebarSelected?.page === location
			? ((($rightSidebarSelected.value.props as { row?: SkillListRow }).row?.key as
					| string
					| undefined) ?? null)
			: null;

	// A summary has no ID. Even one editable team row can share its slug
	// with a team the caller belongs to but cannot edit.
	let resolution = 0;
	$: resolveTeam(selectedKey, mine, activeScopes);
	async function resolveTeam(key: string | null, skills: UserSkill[], scopes: Map<string, string>) {
		const request = ++resolution;
		activeTeam = null;
		const row = skills.find((r) => r.scope === 'team' && key === 'user:' + r.id);
		if (!row || scopes.get(row.slug) !== 'team') return;
		try {
			const skill = await skillsApi.getSkill(row.slug);
			if (request === resolution && skill.scope === 'team' && skill.id && skill.name === row.slug) {
				activeTeam = { slug: row.slug, id: skill.id };
			}
		} catch {
			// Leave ID-based actions available when the active record cannot be verified.
		}
	}

	function menuFor(row: SkillListRow): LqRowMenuItem[] {
		return skillMenuActions(row).map((action): LqRowMenuItem => {
			if (action === 'fork') {
				return {
					id: 'fork',
					label: 'Fork as my own',
					onSelect: () => void goto(skillForkHref(row))
				};
			}
			if (action === 'edit') {
				return {
					id: 'edit',
					label: 'Edit',
					onSelect: () => void goto(`/lq-ai/skills/${row.userSkillId}/edit`)
				};
			}
			return {
				id: 'archive',
				label: 'Archive',
				destructive: true,
				confirmTitle: archiveConfirmTitle(row),
				confirmLabel: 'Archive',
				onSelect: () => void archive(row)
			};
		});
	}

	function showDetails(row: SkillListRow): void {
		pageShell.select(location, {
			label: 'Skill',
			component: SkillDetailsPanel,
			props: {
				row,
				matters: matters ? (matters.get(row.slug) ?? []) : null,
				menuItems: menuFor(row),
				actionError
			}
		});
	}

	/** The row whose details the person opened: focus goes back there when they close them. */
	let selectionVersion = 0;
	let returnFocusKey: string | null = null;

	/** Clear the selection from the page (not the person closing it): focus stays put. */
	function dropSelection(): void {
		selectionVersion++;
		returnFocusKey = null;
		// An action error belongs to the skill that was shown; it goes with it.
		actionError = null;
		pageShell.clearSelection();
	}

	async function toggleDetails(row: SkillListRow): Promise<void> {
		// An error belongs to the skill it was raised on: drop it when the
		// selection changes, so it never shows in another skill's panel.
		actionError = null;
		if (selectedKey === row.key) {
			dropSelection();
			return;
		}
		selectionVersion++;
		showDetails(row);
		returnFocusKey = row.key;
		// As the Tabular cell details do: focus moves into the details (their
		// close button), so their actions are near and, on a phone, focus is
		// not left under the sheet. Closing brings it back to the row.
		await tick();
		focusRightSidebar();
	}

	function rowButton(key: string): HTMLElement | null {
		if (typeof document === 'undefined') return null;
		return document.querySelector<HTMLElement>(`[data-skill-key="${CSS.escape(key)}"]`);
	}

	// The sidebar's Close (or Escape) clears the selection without telling the
	// page: return focus to the row it was opened from. The sidebar first puts
	// focus on its header toggle, so this waits a turn.
	let destroyed = false;
	const stopFollowing = rightSidebarSelected.subscribe((selected) => {
		if (selected !== null || !returnFocusKey) return;
		selectionVersion++;
		const key = returnFocusKey;
		returnFocusKey = null;
		setTimeout(() => {
			if (!destroyed) rowButton(key)?.focus();
		}, 0);
	});
	onDestroy(() => {
		destroyed = true;
		stopFollowing();
	});

	// The sidebar's props are a snapshot: show the selected row again when the
	// rows, its matters or an action error change, and drop it once it is gone
	// or hidden by the search and filters.
	$: refreshSelection(visibleRows, matters, actionError);
	function refreshSelection(..._deps: unknown[]): void {
		const key = selectedKey;
		if (!key) return;
		const row = visibleRows.find((r) => r.key === key);
		if (row) showDetails(row);
		else dropSelection();
	}

	async function archive(row: SkillListRow): Promise<void> {
		if (!row.userSkillId) return;
		const version = selectionVersion;
		actionError = null;
		try {
			await userSkillsApi.deleteUserSkill(row.userSkillId);
			const restoreFocus = !destroyed && version === selectionVersion && selectedKey === row.key;
			if (restoreFocus) dropSelection();
			mine = mine.filter((r) => r.id !== row.userSkillId);
			// Archiving a shadow can expose a team version or the built-in.
			// Attachments to matters do not change, so the matters are kept.
			await tick();
			if (restoreFocus && !destroyed && !selectedKey) searchInput?.focus();
			await load(false);
		} catch (e) {
			if (destroyed || version !== selectionVersion || selectedKey !== row.key) return;
			actionError = e instanceof Error ? e.message : 'Failed to archive skill.';
		}
	}

	function clearFilters(): void {
		query = '';
		typeFilter = TYPE_ALL;
		tagFilter = TAG_ANY;
		usedInFilter = USED_IN_ANY;
		const url = new URL($page.url);
		if (url.searchParams.has('format')) setParam('format', null);
	}

	onMount(() => {
		void load();
		searchInput = document.querySelector<HTMLInputElement>(
			'[data-testid="lq-ai-skills-search"]'
		);
	});

	// The header title is the Customise layout's (P2.4a): the list pages show
	// "Customise" over the tab row, as the boards draw them.
</script>

<svelte:head>
	<title>Skills · LQ.AI</title>
</svelte:head>

<!-- Width and outer padding come from the Customise column (CustomisePage, P2.4a). -->
<div class="lq-skills" data-testid="lq-ai-user-skills">
	<LqSearchRow
		label="Search skills"
		bind:value={query}
		class="lq-skills-search"
		data-testid="lq-ai-skills-search"
	>
		<div slot="action" class="lq-skills-actions">
			<a href="/lq-ai/skills/workspaces" class="lq-skills-btn lq-skills-btn-outline">Saved work</a>
			<a
				href="/lq-ai/skills/new"
				class="lq-skills-btn lq-skills-btn-filled"
				data-testid="lq-ai-user-skills-new-link"
				><IconPlus size={14} stroke={2.2} aria-hidden="true" />New skill</a
			>
		</div>
	</LqSearchRow>

	{#if !firstLoad && rows.length > 0}
		<!-- Mounted only once the list is in: a filter whose value is not yet
		     among its options writes its first option back (S2-3), which would
		     drop a deep-linked ?format= before the formats are known. -->
		<LqFilterRow label="Filter skills" class="lq-skills-filters">
			<LqFilterSelect
				label="Type"
				options={typeOptions}
				bind:value={typeFilter}
				data-testid="lq-ai-skills-filter-type"
			/>
			<LqFilterSelect
				label="Tag"
				options={tagOptions(rows)}
				bind:value={tagFilter}
				data-testid="lq-ai-skills-filter-tag"
			/>
			{#if formatOptions.length > 2}
				<LqFilterSelect
					label="Format"
					options={formatOptions}
					value={activeFormat}
					onValueChange={setFormat}
					data-testid="lq-ai-skills-filter-format"
				/>
			{/if}
			{#if matters && matters.size > 0}
				<LqFilterSelect
					label="Used in"
					options={usedInOptions(matters)}
					bind:value={usedInFilter}
					data-testid="lq-ai-skills-filter-used-in"
				/>
			{/if}
			<LqFilterSelect
				label="Sort"
				options={sortOptions}
				value={activeSort}
				onValueChange={setSort}
				data-testid="lq-ai-skills-sort"
			/>
		</LqFilterRow>
	{/if}

	{#if listError}
		<p class="lq-skills-alert" role="alert">{listError}</p>
	{/if}
	{#if actionError}
		<!-- When the skill is selected its panel announces the error (role="alert"); one alert, not two. -->
		<p class="lq-skills-alert" role={selectedKey ? undefined : "alert"}>{actionError}</p>
	{/if}

	{#if firstLoad}
		<LqText as="p" size="14" tone="secondary">Loading…</LqText>
	{:else if !listError || rows.length > 0}
		<!-- A failed reload (after an archive, say) keeps the rows already shown. -->
		{#if rows.length === 0}
			<LqText as="p" size="14" tone="secondary" data-testid="lq-ai-user-skills-empty">
				You haven't created any skills yet.
				<a href="/lq-ai/skills/new" class="lq-skills-link">Create your first skill</a>.
			</LqText>
		{:else if visibleRows.length === 0}
			<LqText as="p" size="14" tone="secondary" data-testid="lq-ai-user-skills-empty-filtered">
				{#if typeFilter === TYPE_MINE && mine.length === 0}
					You haven't created any skills yet.
					<a href="/lq-ai/skills/new" class="lq-skills-link">Create your first skill</a>, or fork a
					built-in.
				{:else}
					No skills match. <button type="button" class="lq-skills-clear" on:click={clearFilters}
						>Clear filters</button
					>
				{/if}
			</LqText>
		{:else}
			<LqTable caption="Skills" minWidth="0" size="sm" data-testid="lq-ai-skills-table">
				<LqTable.Head hidden>
					<LqTable.Row>
						<LqTable.Th>Skill</LqTable.Th>
						<LqTable.Th width="210px">Tags</LqTable.Th>
						<LqTable.Th width="260px" align="end">Type</LqTable.Th>
					</LqTable.Row>
				</LqTable.Head>
				<LqTable.Body>
					{#each visibleRows as row (row.key)}
						<LqTable.Row
							selected={selectedKey === row.key}
							data-testid={row.kind === 'user' ? 'lq-ai-user-skill-row' : 'lq-ai-builtin-table-skill'}
							data-scope={row.scope}
							data-slug={row.slug}
						>
							<LqTable.Th scope="row" class="lq-skills-name-cell">
								<button
									type="button"
									class="lq-skills-name"
									aria-pressed={selectedKey === row.key}
									data-skill-key={row.key}
									data-testid={row.kind === 'user'
										? 'lq-ai-user-skill-link'
										: 'lq-ai-builtin-skill-link'}
									on:click={() => toggleDetails(row)}
									><span class="lq-skills-title">{row.title}</span>
									<span class="lq-skills-slug">{row.slug}</span></button
								>
							</LqTable.Th>
							<LqTable.Td>
								<LqPillCell
									items={row.tags.map((label) => ({ label }))}
									noun="tag"
									emptyText=""
								/>
							</LqTable.Td>
							<LqTable.Td align="end">
								<span class="lq-skills-types">
									{#if row.overriddenBy}
										<LqPill text="Overridden" data-testid="lq-ai-builtin-overridden-chip" />
									{/if}
									{#if row.shadowsBuiltin}
										<LqPill text="Shadows built-in" data-testid="lq-ai-user-skill-shadow-chip" />
									{/if}
									{#if row.format !== 'prose'}
										<LqPill text={formatLabel(row.format)} data-testid="lq-ai-table-badge" />
									{/if}
									<!-- Neutral outline, like the other marks (houfu's ruling of 16 Nov
									     on the Table, Shadows built-in and Team chips), not the board's fill. -->
									<LqPill
										text={scopeLabel(row)}
										title={scopeLabel(row)}
										data-testid={row.scope === 'team'
											? 'lq-ai-user-skill-team-chip'
											: row.scope === 'user'
												? 'lq-ai-user-skill-personal-chip'
												: 'lq-ai-builtin-chip'}
									/>
								</span>
							</LqTable.Td>
						</LqTable.Row>
					{/each}
				</LqTable.Body>
			</LqTable>
		{/if}
		{#if rows.length > 0}
			<LqListCount
				count={visibleRows.length}
				noun="skill"
				total={filtered ? rows.length : undefined}
			/>
		{/if}
	{/if}
</div>

<style>
	.lq-skills {
		container-type: inline-size;
		display: flex;
		flex-direction: column;
		gap: 16px;
		min-width: 0;
	}
	.lq-skills-actions {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.lq-skills-btn {
		height: 38px;
		box-sizing: border-box;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 0 14px;
		border-radius: var(--lq-radius-pill);
		font-size: 13px;
		font-weight: 600;
		white-space: nowrap;
		text-decoration: none;
	}
	.lq-skills-btn-filled {
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		border: 1px solid var(--lq-accent);
	}
	.lq-skills-btn-filled:hover {
		opacity: 0.9;
	}
	.lq-skills-btn-outline {
		background: transparent;
		color: var(--lq-text);
		border: 1px solid var(--lq-border);
		font-weight: 500;
	}
	.lq-skills-btn-outline:hover {
		background: var(--lq-inset);
	}
	.lq-skills-btn:focus-visible,
	.lq-skills-name:focus-visible,
	.lq-skills-clear:focus-visible,
	.lq-skills-link:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	/* The filter row sits close under the search row, as on the board. */
	.lq-skills :global(.lq-skills-filters) {
		margin-top: -6px;
	}
	/* Stack the cells when the list is narrow, including beside the details panel. */
	.lq-skills :global(.lq-table) {
		table-layout: fixed;
	}
	.lq-skills :global(.lq-skills-name-cell) {
		overflow: hidden;
	}
	.lq-skills-name {
		all: unset;
		box-sizing: border-box;
		display: flex;
		align-items: baseline;
		gap: 8px;
		min-width: 0;
		max-width: 100%;
		cursor: pointer;
		border-radius: var(--lq-radius-input);
	}
	.lq-skills-title {
		min-width: 0;
		flex-shrink: 0;
		max-width: 100%;
		font-size: 14px;
		font-weight: 600;
		color: var(--lq-text);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.lq-skills-name:hover .lq-skills-title {
		text-decoration: underline;
	}
	.lq-skills-slug {
		min-width: 0;
		font-size: 12.5px;
		font-weight: 400;
		color: var(--lq-text-tertiary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.lq-skills-types {
		display: inline-flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 6px;
		max-width: 100%;
		white-space: nowrap;
	}
	/* Three marks or a long team name wrap to a second line; one pill longer
	   than the column ends in an ellipsis; the scope pill's title holds it whole. */
	.lq-skills-types :global(.lq-pill) {
		max-width: 100%;
		min-width: 0;
		overflow: hidden;
	}
	.lq-skills-types :global(.lq-pill-label) {
		display: block;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	@container (max-width: 45rem) {
		.lq-skills :global(.lq-table thead) {
			position: absolute;
			width: 1px;
			clip-path: inset(50%);
		}
		.lq-skills :global(.lq-table tbody tr) {
			display: grid;
			grid-template-columns: minmax(0, 1fr);
			padding-block: 8px;
		}
		.lq-skills :global(.lq-table tbody tr > *) {
			padding-block: 4px;
			text-align: start;
		}
		.lq-skills-name {
			flex-direction: column;
			align-items: flex-start;
			gap: 2px;
			width: 100%;
		}
		.lq-skills-title,
		.lq-skills-slug {
			max-width: 100%;
			white-space: normal;
			overflow-wrap: anywhere;
		}
		.lq-skills-types {
			justify-content: flex-start;
		}
	}
	.lq-skills-alert {
		margin: 0;
		padding: var(--lq-space-3);
		border: 1px solid var(--lq-error-border);
		border-radius: var(--lq-radius-input);
		background: var(--lq-error-bg);
		color: var(--lq-error-text);
		font-size: 14px;
	}
	.lq-skills-link,
	.lq-skills-clear {
		color: var(--lq-text);
		text-decoration: underline;
	}
	.lq-skills-clear {
		all: unset;
		cursor: pointer;
		text-decoration: underline;
		color: var(--lq-text);
		border-radius: var(--lq-radius-input);
	}
	/* Phone width: the actions wrap under the search box instead of squashing it. */
	@media (max-width: 640px) {
		.lq-skills :global(.lq-skills-search) {
			flex-wrap: wrap;
		}
		.lq-skills :global(.lq-skills-search .lq-search-field) {
			flex: 1 1 100%;
		}
	}
</style>

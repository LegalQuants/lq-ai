<script context="module" lang="ts">
	import { buildFrontmatterExtra } from '$lib/lq-ai/skills/tableColumns';

	export interface SkillEditForm {
		displayName: string;
		description: string;
		body: string;
		version: string;
		tagsInput: string;
		outputMode: SkillOutputMode;
		columns: EditableColumn[];
	}

	function parseTags(raw: string): string[] {
		return raw
			.split(',')
			.map((t) => t.trim())
			.filter((t) => t.length > 0);
	}

	export function buildEditChangeSet(
		row: UserSkill | null,
		form: SkillEditForm
	): Partial<{
		display_name: string;
		description: string;
		body: string;
		version: string;
		tags: string[];
		frontmatter_extra: Record<string, unknown>;
	}> {
		if (!row) return {};
		const { displayName, description, body, version, tagsInput, outputMode, columns } = form;
		const diff: ReturnType<typeof buildEditChangeSet> = {};
		const trimmedDisplay = displayName.trim();
		if (trimmedDisplay !== row.display_name) diff.display_name = trimmedDisplay;
		const trimmedDescription = description.trim();
		if (trimmedDescription !== row.description) diff.description = trimmedDescription;
		if (body !== row.body) diff.body = body;
		const trimmedVersion = version.trim();
		if (trimmedVersion && trimmedVersion !== row.version) diff.version = trimmedVersion;
		const newTags = parseTags(tagsInput);
		const oldTags = row.tags ?? [];
		if (newTags.length !== oldTags.length || newTags.some((t, i) => oldTags[i] !== t)) {
			diff.tags = newTags;
		}
		// Preserve the stored spec unless the mode or editable columns changed.
		// Metadata-only saves must not normalize or drop existing frontmatter.
		const prevExtra = row.frontmatter_extra ?? {};
		const newExtra = buildFrontmatterExtra(prevExtra, outputMode, columns);
		if (JSON.stringify(newExtra) !== JSON.stringify(prevExtra)) {
			diff.frontmatter_extra = newExtra;
		}
		return diff;
	}
</script>

<script lang="ts">
	import LqToneIcon from '$lib/lq-ai/components/shared/LqToneIcon.svelte';
	/**
	 * /lq-ai/skills/[id]/edit — edit an existing user-scope skill (D8 / ADR 0012).
	 *
	 * PATCH-driven: only the fields the user actually changes ride to the
	 * server, so an idempotent re-save writes no audit row. The slug is
	 * shown read-only — renaming a slug is out of scope for D8 (would
	 * require a migration of any chat attaching it; deferred as DE).
	 *
	 * The shadow indicator surfaces on edit too: if this skill's slug
	 * matches a built-in, the warning explains that the user's edits
	 * will continue to shape their chats.
	 */
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';

	import { userSkillsApi, skillsApi, teamsApi } from '$lib/lq-ai/api';
	import { LQAIApiError } from '$lib/lq-ai/api/client';
	import ColumnEditor from '$lib/lq-ai/components/ColumnEditor.svelte';
	import {
		columnsFromRaw,
		modeFromExtra,
		newEditableColumn,
		validateColumns,
		type EditableColumn,
		type SkillOutputMode
	} from '$lib/lq-ai/skills/tableColumns';
	import type { UserSkill, SkillSummary, TeamSummary } from '$lib/lq-ai/types';
	import LqText from '$lib/lq-ai/components/shared/LqText.svelte';
	import { usePageShell } from '$lib/lq-ai/rightSidebar';
	import { customiseBreadcrumb } from '$lib/lq-ai/nav';

	let row: UserSkill | null = null;
	let builtinSlugs = new Set<string>();
	let teamNamesById = new Map<string, string>();
	let loading = true;
	let loadError: string | null = null;

	let displayName = '';
	let description = '';
	let version = '';
	let tagsInput = '';
	let body = '';
	// DE-297 — table-mode authoring state, seeded from frontmatter_extra.
	let outputMode: SkillOutputMode = 'prose';
	let columns: EditableColumn[] = [newEditableColumn()];
	let showColumnErrors = false;

	let submitting = false;
	let submitError: string | null = null;
	let saveOk: string | null = null;
	let actionError: string | null = null;

	$: skillId = $page.params.id;
	$: justCreated = $page.url.searchParams.get('created') === '1';
	$: shadowsBuiltIn = row !== null && builtinSlugs.has(row.slug);

	async function load(): Promise<void> {
		loading = true;
		loadError = null;
		try {
			const [skill, builtins, myTeams] = await Promise.all([
				userSkillsApi.getUserSkill(skillId as string),
				skillsApi.listSkills('builtin'),
				teamsApi.listMyTeams()
			]);
			row = skill;
			builtinSlugs = new Set(builtins.map((s: SkillSummary) => s.name));
			teamNamesById = new Map((myTeams as TeamSummary[]).map((t) => [t.id, t.name]));
			displayName = skill.display_name;
			description = skill.description;
			version = skill.version;
			tagsInput = (skill.tags ?? []).join(', ');
			body = skill.body;
			outputMode = modeFromExtra(skill.frontmatter_extra);
			const loadedColumns = columnsFromRaw(skill.frontmatter_extra?.['columns']);
			columns = loadedColumns && loadedColumns.length > 0 ? loadedColumns : [newEditableColumn()];
			showColumnErrors = false;
		} catch (e) {
			console.error('user-skills/edit: load failed', e);
			if (e instanceof LQAIApiError && e.status === 404) {
				loadError = "That skill no longer exists, or it isn't one of yours.";
			} else {
				loadError = e instanceof Error ? e.message : 'Failed to load the skill.';
			}
		} finally {
			loading = false;
		}
	}

	function changeSet() {
		return buildEditChangeSet(row, {
			displayName,
			description,
			body,
			version,
			tagsInput,
			outputMode,
			columns
		});
	}

	async function save(): Promise<void> {
		if (!row) return;
		const diff = changeSet();
		// Validate a new spec, not an untouched legacy spec on a metadata-only save.
		if (diff.frontmatter_extra && outputMode === 'table' && !validateColumns(columns).valid) {
			showColumnErrors = true;
			submitError = 'Fix the column errors before saving.';
			return;
		}
		if (Object.keys(diff).length === 0) {
			saveOk = 'Nothing to save — no changes.';
			return;
		}
		submitting = true;
		submitError = null;
		saveOk = null;
		try {
			const updated = await userSkillsApi.updateUserSkill(row.id, diff);
			row = updated;
			displayName = updated.display_name;
			description = updated.description;
			version = updated.version;
			body = updated.body;
			tagsInput = (updated.tags ?? []).join(', ');
			outputMode = modeFromExtra(updated.frontmatter_extra);
			const savedColumns = columnsFromRaw(updated.frontmatter_extra?.['columns']);
			columns = savedColumns && savedColumns.length > 0 ? savedColumns : [newEditableColumn()];
			showColumnErrors = false;
			saveOk = 'Saved.';
		} catch (e) {
			console.error('user-skills/edit: save failed', e);
			submitError = e instanceof Error ? e.message : 'Failed to save changes.';
		} finally {
			submitting = false;
		}
	}

	async function archive(): Promise<void> {
		if (!row) return;
		const confirmed = window.confirm(
			`Archive "${row.display_name}"? You can recreate at the same slug afterwards.`
		);
		if (!confirmed) return;
		actionError = null;
		try {
			await userSkillsApi.deleteUserSkill(row.id);
			goto('/lq-ai/skills');
		} catch (e) {
			console.error('user-skills/edit: archive failed', e);
			actionError = e instanceof Error ? e.message : 'Failed to archive skill.';
		}
	}

	onMount(() => {
		load();
	});

	// The page title in the shell header, under "Customise / <area>" (S2-2, P2.4a).
	usePageShell({ title: 'Edit skill', breadcrumb: customiseBreadcrumb('skills') });
</script>

<div class="p-4 max-w-3xl mx-auto" data-testid="lq-ai-user-skill-edit">
	<header class="mb-4 flex items-center justify-between">
		<div>
			{#if row}
				<LqText as="p" size="12" tone="tertiary" class="mt-1">
					<code class="font-mono">{row.slug}</code> · v{row.version}
					{#if row.scope === 'team' && row.owner_team_id}
						·
						<span
							class="inline-flex items-center px-1.5 py-0.5 rounded-[var(--lq-radius-pill)] text-[10px] uppercase tracking-wide lq-t-info-bg lq-t-info-text"
							data-testid="lq-ai-user-skill-edit-team-chip"
						>
							Team · {teamNamesById.get(row.owner_team_id) ?? 'unknown'}
						</span>
					{:else}
						·
						<span class="lq-t-text2">Personal</span>
					{/if}
				</LqText>
			{/if}
		</div>
		<a href="/lq-ai/skills" class="lq-btn-secondary"> Back </a>
	</header>

	{#if justCreated}
		<div
			class="mb-4 p-3 rounded-[var(--lq-radius-input)] border lq-t-success-border lq-t-success-bg lq-t-success text-sm"
			role="status"
		>
			Created. Tweak the body or version and Save to bump.
		</div>
	{/if}
	{#if loadError}
		<div
			class="mb-4 p-3 rounded-[var(--lq-radius-input)] border lq-t-error-border lq-t-error-bg lq-t-error-strong text-sm"
			role="alert"
		>
			{loadError}
		</div>
	{/if}
	{#if loading}
		<LqText as="p" size="14" tone="secondary">Loading…</LqText>
	{:else if row}
		{#if shadowsBuiltIn}
			<div
				class="mb-4 p-2 rounded-[var(--lq-radius-input)] border lq-t-warning-border lq-t-warning-bg lq-t-warning-text text-xs"
				role="status"
				data-testid="lq-ai-user-skill-edit-shadow-warning"
			>
				<LqToneIcon tone="warning" />
				This skill shadows the built-in <code class="font-mono">{row.slug}</code>.
				{#if row.scope === 'team'}
					When any member of this team attaches it to a chat, the team's version shapes the system
					prompt — the built-in is hidden for them. A user-scope shadow at the same slug (per-user)
					would in turn take precedence over the team version.
				{:else}
					When you attach it to a chat, your version shapes the system prompt — the built-in is
					hidden for you. Other users still see the built-in unless they're in a team that also
					shadows this slug.
				{/if}
			</div>
		{/if}
		{#if submitError}
			<div
				class="mb-4 p-3 rounded-[var(--lq-radius-input)] border lq-t-error-border lq-t-error-bg lq-t-error-strong text-sm"
				role="alert"
			>
				{submitError}
			</div>
		{/if}
		{#if actionError}
			<div
				class="mb-4 p-3 rounded-[var(--lq-radius-input)] border lq-t-error-border lq-t-error-bg lq-t-error-strong text-sm"
				role="alert"
			>
				{actionError}
			</div>
		{/if}
		{#if saveOk}
			<div
				class="mb-4 p-3 rounded-[var(--lq-radius-input)] border lq-t-success-border lq-t-success-bg lq-t-success text-sm"
				role="status"
				data-testid="lq-ai-user-skill-edit-saved"
			>
				{saveOk}
			</div>
		{/if}

		<form
			class="space-y-4"
			on:submit|preventDefault={save}
			data-testid="lq-ai-user-skill-edit-form"
		>
			<label class="block">
				<LqText as="span" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide">Slug</LqText>
				<input
					type="text"
					readonly
					value={row.slug}
					class="mt-1 w-full rounded-[var(--lq-radius-input)] lq-t-border lq-t-inset text-sm font-mono lq-t-text2"
				/>
				<LqText as="p" size="12" tone="tertiary" class="mt-1">
					Slugs are immutable in D8 — archive and recreate if you need a different one.
				</LqText>
			</label>

			<label class="block">
				<LqText as="span" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide">Display name</LqText>
				<input
					type="text"
					bind:value={displayName}
					required
					maxlength="200"
					class="mt-1 w-full rounded-[var(--lq-radius-input)] lq-t-border-strong text-sm"
				/>
			</label>

			<label class="block">
				<LqText as="span" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide">Description</LqText>
				<input
					type="text"
					bind:value={description}
					required
					maxlength="2000"
					class="mt-1 w-full rounded-[var(--lq-radius-input)] lq-t-border-strong text-sm"
				/>
			</label>

			<div class="grid grid-cols-1 md:grid-cols-2 gap-4">
				<label class="block">
					<LqText as="span" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide">Version</LqText>
					<input
						type="text"
						bind:value={version}
						maxlength="50"
						class="mt-1 w-full rounded-[var(--lq-radius-input)] lq-t-border-strong text-sm font-mono"
					/>
					<LqText as="p" size="12" tone="tertiary" class="mt-1">Bump on edits; the audit log records before/after.</LqText>
				</label>
				<label class="block">
					<LqText as="span" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide">Tags (comma-separated)</LqText>
					<input
						type="text"
						bind:value={tagsInput}
						class="mt-1 w-full rounded-[var(--lq-radius-input)] lq-t-border-strong text-sm"
					/>
				</label>
			</div>

			<div class="block">
				<LqText as="span" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide">Output</LqText>
				<div class="mt-1 flex items-center gap-4" role="radiogroup" aria-label="output mode">
					<label class="flex items-center gap-1.5 text-sm cursor-pointer">
						<input
							type="radio"
							name="lq-ai-user-skill-edit-output-mode"
							value="prose"
							bind:group={outputMode}
							data-testid="lq-ai-user-skill-edit-mode-prose"
						/>
						Prose (default)
					</label>
					<label class="flex items-center gap-1.5 text-sm cursor-pointer">
						<input
							type="radio"
							name="lq-ai-user-skill-edit-output-mode"
							value="table"
							bind:group={outputMode}
							data-testid="lq-ai-user-skill-edit-mode-table"
						/>
						Table
					</label>
				</div>
				<LqText as="p" size="12" tone="tertiary" class="mt-1">
					Table-mode skills produce a row-per-document grid in the Tabular Review wizard; each
					column defines one extraction query.
				</LqText>
			</div>

			{#if outputMode === 'table'}
				<ColumnEditor bind:columns showErrors={showColumnErrors} />
			{:else}
				<label class="block">
					<LqText as="span" size="12" weight="semibold" tone="tertiary" transform="uppercase" tracking="wide">Body (Markdown system prompt)</LqText>
					<textarea
						bind:value={body}
						rows="16"
						required
						maxlength="200000"
						class="mt-1 w-full rounded-[var(--lq-radius-input)] lq-t-border-strong text-sm font-mono"
					></textarea>
				</label>
			{/if}

			<div class="flex items-center justify-between pt-2">
				<button
					type="button"
					class="lq-btn-danger"
					on:click={archive}
					data-testid="lq-ai-user-skill-edit-archive-btn"
				>
					Archive
				</button>
				<button
					type="submit"
					disabled={submitting}
					class="lq-btn-primary"
					data-testid="lq-ai-user-skill-edit-save-btn"
				>
					{submitting ? 'Saving…' : 'Save changes'}
				</button>
			</div>
		</form>
	{/if}
</div>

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
	}
	.lq-btn-primary:disabled {
		background: var(--lq-text-tertiary);
		cursor: not-allowed;
	}

	.lq-btn-secondary {
		background: transparent;
		color: var(--lq-text-secondary);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		padding: 6px 12px;
		font-size: 12px;
		cursor: pointer;
		text-decoration: none;
		display: inline-flex;
		align-items: center;
	}
	.lq-btn-secondary:hover {
		background: var(--lq-inset);
	}

	.lq-btn-danger {
		background: transparent;
		color: var(--lq-error);
		border: 1px solid var(--lq-error);
		border-radius: var(--lq-radius-pill);
		padding: 6px 12px;
		font-size: 12px;
		cursor: pointer;
	}
	.lq-btn-danger:hover {
		background: var(--lq-error-soft);
	}

	/* Colour tokens replacing Tailwind palette utilities (S1-1b). */
	.lq-t-border {
		border-color: var(--lq-border);
	}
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
	.lq-t-info-bg {
		background-color: var(--lq-info-bg);
	}
	.lq-t-info-text {
		color: var(--lq-info-text);
	}
	.lq-t-inset {
		background-color: var(--lq-inset);
	}
	.lq-t-success {
		color: var(--lq-success);
	}
	.lq-t-success-bg {
		background-color: var(--lq-success-bg);
	}
	.lq-t-success-border {
		border-color: var(--lq-success-border);
	}
	.lq-t-text2 {
		color: var(--lq-text-secondary);
	}
	.lq-t-warning-bg {
		background-color: var(--lq-warning-bg);
	}
	.lq-t-warning-border {
		border-color: var(--lq-warning-border);
	}
	.lq-t-warning-text {
		color: var(--lq-warning-text);
	}
</style>

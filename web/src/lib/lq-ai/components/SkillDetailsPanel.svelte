<script lang="ts">
	/**
	 * The selected skill in the right sidebar of the Skills list (P2.4b;
	 * board #09; C19, C44, C45): its name linking to its page, the
	 * "slug · version · scope" line, the description, "Try it" and a ⋯ menu
	 * ("Fork as my own"; Edit and Archive for the caller's own skills), then
	 * the matters it is attached to.
	 *
	 * The page owns every action: the menu items arrive with their handlers,
	 * so Archive keeps the page's confirm step (LqRowMenu) and its server call.
	 * An overridden built-in shows only the notice and a link to the active
	 * version, as the list did before the redesign.
	 */
	import { IconArrowUpRight, IconFolder } from '@tabler/icons-svelte';
	import LqText from './shared/LqText.svelte';
	import LqRowMenu from './shared/LqRowMenu.svelte';
	import type { LqRowMenuItem } from './shared/types';
	import {
		rowHasPage,
		skillMetaLine,
		skillPageHref,
		type SkillListRow,
		type SkillMatter
	} from '../skills/skillsList';

	export let row: SkillListRow;
	/** The matters this skill is attached to; null when they could not be loaded. */
	export let matters: SkillMatter[] | null = [];
	export let menuItems: LqRowMenuItem[] = [];
	/** An action that failed (Archive), shown here because the sheet covers the page. */
	export let actionError: string | null = null;
	// After a confirmed Archive the menu's button may soon unmount (S2-3): focus
	// moves to the panel itself while the archive runs. On success the page
	// moves it on to the search box; on failure the error shows here.
	let rootEl: HTMLElement | null = null;
	function afterConfirm(): void {
		rootEl?.focus();
	}

	$: hasPage = rowHasPage(row);
	$: href = skillPageHref(row);
</script>

<div class="lq-skill-details" data-testid="lq-ai-skill-details" tabindex="-1" bind:this={rootEl}>
	<div class="lq-skill-details-head">
		<h3 class="lq-skill-details-name">
			{#if hasPage}
				<a {href} class="lq-skill-details-link" data-testid="lq-ai-skill-details-link"
					>{row.title}<IconArrowUpRight size={15} stroke={2} aria-hidden="true" /></a
				>
			{:else}
				{row.title}
			{/if}
		</h3>
		<LqText as="p" size="12.5" tone="tertiary" data-testid="lq-ai-skill-details-meta"
			>{skillMetaLine(row)}</LqText
		>
		{#if row.shadowsBuiltin}
			<LqText as="p" size="12.5" tone="tertiary" data-testid="lq-ai-skill-details-shadows"
				>Shadows the built-in at this slug.</LqText
			>
		{/if}
		{#if row.updatedAt}
			<LqText as="p" size="12.5" tone="tertiary" data-testid="lq-ai-skill-details-updated"
				>Updated {new Date(row.updatedAt).toLocaleString()}</LqText
			>
		{/if}
	</div>

	{#if row.kind === 'builtin' && row.overriddenBy}
		<LqText as="p" size="13" tone="secondary" data-testid="lq-ai-builtin-shadow-notice">
			Your {row.overriddenBy === 'user' ? 'personal' : 'team'} version overrides this built-in.
			<a class="lq-skill-details-inline-link" {href}>Open active version</a>
		</LqText>
	{:else if !hasPage}
		<LqText as="p" size="13" tone="secondary">
			{#if row.overriddenBy}
				{row.overriddenBy === 'user' ? 'Your personal version' : 'Another team version'} is active for this slug.
			{:else}
				Slug-based actions are unavailable until the active version is verified.
			{/if}
		</LqText>
	{/if}

	{#if row.description}
		<LqText as="p" size="13.5" tone="secondary" leading="relaxed" class="lq-skill-details-desc"
			>{row.description}</LqText
		>
	{/if}

	{#if actionError}
		<p class="lq-skill-details-error" role="alert">{actionError}</p>
	{/if}

	{#if hasPage || menuItems.length > 0}
		<div class="lq-skill-details-actions">
			{#if hasPage}
				<a
					href={`${href}?tab=try`}
					class="lq-skill-details-try"
					data-testid="lq-ai-skill-details-try">Try it</a
				>
			{/if}
			{#if menuItems.length > 0}
				<LqRowMenu
					rowId={row.key}
					subject={row.title}
					variant="outline"
					items={menuItems}
					onAfterConfirm={afterConfirm}
					data-testid="lq-ai-skill-details-menu"
				/>
			{/if}
		</div>
	{/if}

	{#if matters !== null}
		<section class="lq-skill-details-section" aria-labelledby="lq-skill-used-in">
			<h4 id="lq-skill-used-in" class="lq-skill-details-subhead">Used in</h4>
			{#if matters.length === 0}
				<LqText as="p" size="13" tone="tertiary">No matters yet.</LqText>
			{:else}
				<ul class="lq-skill-details-matters">
					{#each matters as m (m.id)}
						<li>
							<a href={`/lq-ai/matters/${encodeURIComponent(m.id)}`} class="lq-skill-details-matter"
								><IconFolder size={15} stroke={1.75} aria-hidden="true" />{m.name}</a
							>
						</li>
					{/each}
				</ul>
			{/if}
		</section>
	{/if}
</div>

<style>
	.lq-skill-details:focus {
		outline: none;
	}
	.lq-skill-details {
		display: flex;
		flex-direction: column;
		gap: 18px;
		padding: var(--lq-space-4) 20px 20px;
		min-width: 0;
	}
	.lq-skill-details-head {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}
	.lq-skill-details-name {
		margin: 0;
		font-size: 20px;
		font-weight: 700;
		letter-spacing: -0.01em;
		color: var(--lq-text);
		overflow-wrap: anywhere;
	}
	.lq-skill-details-link {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--lq-text);
		text-decoration: none;
	}
	.lq-skill-details-link :global(svg) {
		flex: none;
		color: var(--lq-text-tertiary);
	}
	.lq-skill-details-link:hover {
		text-decoration: underline;
	}
	.lq-skill-details-link:focus-visible,
	.lq-skill-details-try:focus-visible,
	.lq-skill-details-matter:focus-visible,
	.lq-skill-details-inline-link:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-skill-details-inline-link {
		color: var(--lq-text);
		text-decoration: underline;
	}
	.lq-skill-details-actions {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.lq-skill-details-try {
		height: 34px;
		display: inline-flex;
		align-items: center;
		padding: 0 16px;
		border-radius: var(--lq-radius-pill);
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		font-size: 13px;
		font-weight: 600;
		text-decoration: none;
	}
	.lq-skill-details-try:hover {
		opacity: 0.9;
	}
	.lq-skill-details-error {
		margin: 0;
		padding: var(--lq-space-2) var(--lq-space-3);
		border: 1px solid var(--lq-error-border);
		border-radius: var(--lq-radius-input);
		background: var(--lq-error-bg);
		color: var(--lq-error-text);
		font-size: 13px;
	}
	.lq-skill-details-section {
		display: flex;
		flex-direction: column;
		gap: 8px;
		border-top: 1px solid var(--lq-border);
		padding-top: 16px;
	}
	.lq-skill-details-subhead {
		margin: 0;
		font-size: 12px;
		font-weight: 600;
		/* Secondary, not tertiary: tertiary fails 4.5:1 at this size on --lq-inset. */
		color: var(--lq-text-secondary);
	}
	.lq-skill-details-matters {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.lq-skill-details-matter {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 13.5px;
		color: var(--lq-text);
		text-decoration: none;
	}
	.lq-skill-details-matter :global(svg) {
		flex: none;
		color: var(--lq-text-secondary);
	}
	.lq-skill-details-matter:hover {
		text-decoration: underline;
	}
</style>

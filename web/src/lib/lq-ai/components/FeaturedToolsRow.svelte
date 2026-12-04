<script lang="ts">
	/**
	 * Home's tools (board #03, C23). The Appearance setting "Featured tools" still decides how they
	 * are drawn: "Inline toolbar only" draws the board's row of pills; "Prominent cards" (the
	 * default) draws cards with a line each. Both keep every tool and its destination: the board's
	 * five first, then Enhance Prompt (kept while F7 is open) and Autonomous (no board).
	 */
	import { preferences } from '$lib/lq-ai/stores/preferences';
	import { homeTools } from '../home/tools';
	import {
		IconBooks,
		IconClipboardList,
		IconPencil,
		IconPlayerPlay,
		IconRobot,
		IconSparkles,
		IconTable
	} from '@tabler/icons-svelte';

	const ICONS = {
		'apply-skill': IconPlayerPlay,
		playbooks: IconClipboardList,
		tabular: IconTable,
		'skill-creator': IconPencil,
		knowledge: IconBooks,
		enhance: IconSparkles,
		autonomous: IconRobot
	} as const;

	$: mode = $preferences.featured_tools;
	$: tools = homeTools($preferences.autonomous_enabled);
</script>

<!-- Each link is named by its visible text (WCAG 2.5.3, label in name). -->
<nav class="lq-home-tools" aria-label="Tools" data-mode={mode}>
	{#if mode === 'prominent'}
		<ul class="lq-home-tool-cards">
			{#each tools as tool (tool.id)}
				<li>
					<a href={tool.href} class="lq-home-tool-card" data-testid="lq-nav-{tool.id}">
						<span class="lq-home-tool-head">
							<span class="lq-home-tool-icon" aria-hidden="true"
								><svelte:component this={ICONS[tool.id]} size={16} stroke={1.75} /></span
							>
							<span class="lq-home-tool-title">{tool.title}</span>
						</span>
						<span class="lq-home-tool-desc">{tool.description}</span>
					</a>
				</li>
			{/each}
		</ul>
	{:else}
		<ul class="lq-home-tool-pills">
			{#each tools as tool (tool.id)}
				<li>
					<a href={tool.href} class="lq-home-tool-pill" data-testid="lq-nav-{tool.id}">
						<span class="lq-home-tool-icon" aria-hidden="true"
							><svelte:component this={ICONS[tool.id]} size={15} stroke={1.75} /></span
						>
						{tool.title}
					</a>
				</li>
			{/each}
		</ul>
	{/if}
</nav>

<style>
	.lq-home-tools {
		width: 100%;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.lq-home-tool-pills {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--lq-space-2);
	}
	.lq-home-tool-pill {
		/* 34 px: the board's pill height (as the message box's buttons). */
		min-height: 34px;
		display: inline-flex;
		align-items: center;
		gap: var(--lq-space-2);
		padding: 0 var(--lq-space-3);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		font-size: 13px;
		color: var(--lq-text);
		text-decoration: none;
		background: transparent;
	}
	.lq-home-tool-pill:hover {
		background: var(--lq-surface-muted);
	}
	.lq-home-tool-cards {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
		gap: var(--lq-space-3);
	}
	.lq-home-tool-cards li {
		display: flex;
	}
	.lq-home-tool-card {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-1);
		padding: var(--lq-space-3);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-card);
		background: var(--lq-raised);
		color: var(--lq-text);
		text-decoration: none;
	}
	.lq-home-tool-card:hover {
		border-color: var(--lq-text-tertiary);
	}
	.lq-home-tool-head {
		display: inline-flex;
		align-items: center;
		gap: var(--lq-space-2);
	}
	.lq-home-tool-title {
		font-size: 13.5px;
		font-weight: 600;
	}
	.lq-home-tool-desc {
		font-size: 12.5px;
		line-height: 1.45;
		color: var(--lq-text-secondary);
	}
	.lq-home-tool-icon {
		display: inline-flex;
		flex: none;
	}
	.lq-home-tool-pill:focus-visible,
	.lq-home-tool-card:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
</style>

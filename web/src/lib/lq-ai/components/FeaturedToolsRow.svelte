<script lang="ts">
	/**
	 * Home's tools (board #03, C23): the board's row of pills, for everyone. The board's five
	 * first, then Enhance Prompt and Autonomous (no board), each to main's destination.
	 *
	 * The Appearance setting "Featured tools" used to choose between these pills and cards with a
	 * line each. The committee removed that setting on 13 December 2026 (mini-PRD Q5), so Home no
	 * longer reads it. The stored value is kept, unread.
	 */
	import { autonomousChromeEnabled } from '$lib/lq-ai/stores/preferences';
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

	$: tools = homeTools($autonomousChromeEnabled);
</script>

<!-- Each link is named by its visible text (WCAG 2.5.3, label in name). -->
<nav class="lq-home-tools" aria-label="Tools">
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
	.lq-home-tool-icon {
		display: inline-flex;
		flex: none;
	}
	.lq-home-tool-pill:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
</style>

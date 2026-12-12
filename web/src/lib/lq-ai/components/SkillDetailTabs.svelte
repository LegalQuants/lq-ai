<script lang="ts">
	/**
	 * The tab row of a skill's page (board #10; C47): pill tabs, and at the
	 * row's end the page's own actions (the default slot: the ⋯ menu and the
	 * actions main has that the board does not draw). Which tabs show is
	 * `skillTabs` in `skills/skillPage.ts`.
	 */
	import type { SkillTab } from '../skills/skillPage';

	export let tabs: { id: SkillTab; label: string }[];
	export let activeTab: SkillTab = 'instructions';
	export let onTabChange: (tab: SkillTab) => void;
</script>

<div class="lq-skill-tabrow">
	<nav role="tablist" aria-label="Skill detail tabs" class="lq-skill-tabs">
		{#each tabs as t (t.id)}
			<button
				role="tab"
				type="button"
				aria-selected={activeTab === t.id}
				class:active={activeTab === t.id}
				on:click={() => onTabChange(t.id)}>{t.label}</button
			>
		{/each}
	</nav>
	{#if $$slots.default}
		<div class="lq-skill-tab-actions"><slot /></div>
	{/if}
</div>

<style>
	.lq-skill-tabrow {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--lq-space-2);
		padding-bottom: 14px;
		border-bottom: 1px solid var(--lq-border);
	}
	.lq-skill-tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.lq-skill-tabs button {
		height: 34px;
		display: inline-flex;
		align-items: center;
		padding: 0 16px;
		border: 0;
		border-radius: var(--lq-radius-pill);
		background: transparent;
		color: var(--lq-text-secondary);
		font-size: 13.5px;
		cursor: pointer;
	}
	.lq-skill-tabs button:hover {
		background: var(--lq-inset);
	}
	.lq-skill-tabs button.active {
		background: var(--lq-accent);
		color: var(--lq-on-accent);
		font-weight: 600;
	}
	.lq-skill-tabs button:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-skill-tab-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--lq-space-2);
	}
</style>

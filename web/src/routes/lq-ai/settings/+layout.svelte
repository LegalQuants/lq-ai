<script lang="ts">
	import { page } from '$app/stores';
	import { usePageShell } from '$lib/lq-ai/rightSidebar';
	import { settingsTabs } from '$lib/lq-ai/settingsTabs';

	$: tabs = settingsTabs($page.url.pathname);

	// The page title in the shell header (interface-redesign S2-2).
	usePageShell({ title: 'Account settings' });
</script>

<!-- A pill tab row across the top, the section below it (boards #45 and #46, C30). -->
<div class="settings-shell">
	<nav class="settings-tabs" aria-label="Account settings sections">
		{#each tabs as tab (tab.href)}
			<a
				href={tab.href}
				class="settings-tab"
				class:settings-tab--current={tab.current}
				aria-current={tab.current ? 'page' : undefined}
			>
				{tab.label}
			</a>
		{/each}
	</nav>
	<div class="settings-content">
		<slot />
	</div>
</div>

<style>
	.settings-shell {
		display: flex;
		flex-direction: column;
		gap: 18px;
		width: 100%;
		max-width: 760px;
		margin: 0 auto;
		padding: var(--lq-space-5) var(--lq-space-4) var(--lq-space-8);
		box-sizing: border-box;
	}

	@media (min-width: 640px) {
		.settings-shell {
			padding-left: 28px;
			padding-right: 28px;
		}
	}

	.settings-tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 2px;
	}

	.settings-tab {
		height: 32px;
		display: inline-flex;
		align-items: center;
		padding: 0 13px;
		border-radius: var(--lq-radius-pill);
		color: var(--lq-text-secondary);
		font-size: 13px;
		text-decoration: none;
		transition:
			color 0.12s,
			background 0.12s;
	}

	.settings-tab:hover {
		color: var(--lq-text);
		background: var(--lq-surface-hover);
	}

	.settings-tab:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}

	.settings-tab--current,
	.settings-tab--current:hover {
		font-weight: 600;
		background: var(--lq-accent);
		color: var(--lq-on-accent);
	}

	.settings-content {
		min-width: 0;
	}
</style>

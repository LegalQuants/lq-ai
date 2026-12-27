<script lang="ts">
	/**
	 * The page header of the redesigned LQ.AI shell (interface-redesign work
	 * plan, Annex B P1.4; proposed ADR 0045 C14): a 52 px row over the main
	 * column only, not over either sidebar. Rendered by
	 * `routes/lq-ai/+layout.svelte` on signed-in routes, and only when the
	 * current page published a title (`$lib/lq-ai/rightSidebar`).
	 *
	 * The title is the page's one `h1`. A breadcrumb, when published, comes
	 * before it as links ("parent / title", as on the chat board), and the
	 * page's actions sit at the right end before the sidebar toggle (S2-1). A
	 * long title or crumb is cut with an ellipsis, never wrapped.
	 *
	 * When the page also published right-sidebar content (or a selected item),
	 * the header carries the toggle that shows and hides it. The toggle is
	 * where focus returns when the sidebar closes.
	 */
	import { tick } from 'svelte';
	import { IconChevronDown, IconLayoutSidebarRight } from '@tabler/icons-svelte';
	import LqButton from './shared/LqButton.svelte';
	import {
		RIGHT_SIDEBAR_ID,
		closeRightSidebar,
		focusRightSidebar,
		pageHeaderContent,
		rightSidebarContent,
		rightSidebarLocation,
		rightSidebarNarrow,
		rightSidebarOpen,
		rightSidebarOverlayLabel,
		rightSidebarSelected,
		setRightSidebarOpen,
		shownRightSidebarContent
	} from '../rightSidebar';

	/** The current page; the sidebar's state is remembered per page. */
	export let pathname: string;
	/** The query string; a selected item belongs to the path plus the query. */
	export let search = '';

	$: location = rightSidebarLocation(pathname, search);
	$: sidebar = shownRightSidebarContent(
		location,
		$rightSidebarContent,
		$rightSidebarOverlayLabel,
		$rightSidebarSelected
	);
	$: label = sidebar?.label.toLowerCase() ?? '';
	// Shell content shown over the page's own (the notification list) is always open.
	$: shown = $rightSidebarOverlayLabel !== null || $rightSidebarOpen;
	$: crumbs = $pageHeaderContent?.breadcrumb ?? [];
	$: actions = $pageHeaderContent?.actions ?? [];
	$: titleAction = $pageHeaderContent?.titleAction ?? null;

	async function toggle(): Promise<void> {
		if (shown) {
			const { opener } = closeRightSidebar(pathname, $rightSidebarNarrow, undefined, location);
			await tick();
			if (opener?.isConnected) opener.focus();
			return;
		}
		setRightSidebarOpen(pathname, true, $rightSidebarNarrow);
		await tick();
		focusRightSidebar();
	}
</script>

{#if $pageHeaderContent}
	<header class="lq-page-header" data-testid="lq-page-header">
		<div class="lq-page-header-lead">
			{#if crumbs.length}
				<nav class="lq-page-header-crumbs" aria-label="Breadcrumb" data-testid="lq-page-header-breadcrumb">
					<ol>
						{#each crumbs as crumb}
							<li>
								<a href={crumb.href}>{crumb.label}</a>
								<span class="lq-page-header-sep" aria-hidden="true">/</span>
							</li>
						{/each}
					</ol>
				</nav>
			{/if}
			<!-- The full title as a tooltip, since a long one is cut with an ellipsis. -->
			<h1 class="lq-page-header-title" title={$pageHeaderContent.title}>{$pageHeaderContent.title}</h1>
			{#if titleAction}
				<button
					type="button"
					class="lq-page-header-title-action"
					aria-label={titleAction.label}
					title={titleAction.label}
					aria-controls={titleAction.controls}
					aria-expanded={titleAction.expanded === undefined ? undefined : titleAction.expanded}
					data-testid={titleAction.testId}
					data-page-header-title-action
					on:click={() => titleAction?.onSelect()}
				>
					<IconChevronDown size={14} stroke={2} aria-hidden="true" />
				</button>
			{/if}
		</div>
		{#if actions.length || sidebar}
			<div class="lq-page-header-end">
				{#each actions as action}
					{#if action.href !== undefined && !action.disabled}
						<a
							class="lq-page-header-action"
							class:lq-page-header-action-primary={action.variant === 'primary'}
							href={action.href}
							data-testid={action.testId}>{action.label}</a
						>
					{:else}
						<LqButton
							variant={action.variant === 'primary' ? 'filled' : 'outline'}
							tone={action.variant === 'primary' ? 'accent' : 'neutral'}
							size="sm"
							disabled={action.disabled}
							data-testid={action.testId}
							on:click={() => action.onSelect?.()}>{action.label}</LqButton
						>
					{/if}
				{/each}
				{#if sidebar}
					<button
						type="button"
						class="lq-page-header-toggle"
						aria-controls={RIGHT_SIDEBAR_ID}
						aria-expanded={shown}
						aria-label={shown ? `Hide ${label}` : `Show ${label}`}
						title={shown ? `Hide ${label}` : `Show ${label}`}
						data-testid="lq-page-header-sidebar-toggle"
						on:click={toggle}
					>
						<IconLayoutSidebarRight size={18} aria-hidden="true" />
					</button>
				{/if}
			</div>
		{/if}
	</header>
{/if}

<style>
	.lq-page-header {
		height: 52px;
		box-sizing: border-box;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--lq-space-3);
		padding: 0 var(--lq-space-4) 0 var(--lq-space-6);
		border-bottom: 1px solid var(--lq-border);
		background: var(--lq-canvas);
		min-width: 0;
	}
	/* The breadcrumb and title share the row and shrink before the actions do. */
	.lq-page-header-lead {
		display: flex;
		align-items: center;
		gap: var(--lq-space-2);
		min-width: 0;
		flex: 1 1 auto;
	}
	.lq-page-header-crumbs {
		min-width: 0;
		flex: 0 1 auto;
	}
	.lq-page-header-crumbs ol {
		display: flex;
		align-items: center;
		gap: var(--lq-space-2);
		margin: 0;
		padding: 0;
		list-style: none;
		min-width: 0;
	}
	.lq-page-header-crumbs li {
		display: flex;
		align-items: center;
		gap: var(--lq-space-2);
		min-width: 0;
	}
	.lq-page-header-crumbs a {
		min-width: 0;
		max-width: 16rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 13.5px;
		color: var(--lq-text-secondary);
		text-decoration: none;
	}
	.lq-page-header-crumbs a:hover {
		color: var(--lq-text);
		text-decoration: underline;
	}
	.lq-page-header-crumbs a:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
		border-radius: var(--lq-radius-tile);
	}
	.lq-page-header-sep {
		flex-shrink: 0;
		font-size: 13.5px;
		color: var(--lq-text-tertiary);
	}
	.lq-page-header-title {
		margin: 0;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 14.5px;
		font-weight: 600;
		color: var(--lq-text);
	}
	/* The board's 26 px chevron after the title (#05, C18): quiet until hovered. */
	.lq-page-header-title-action {
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 26px;
		height: 26px;
		padding: 0;
		border: 0;
		border-radius: var(--lq-radius-pill);
		background: transparent;
		color: var(--lq-text-secondary);
		cursor: pointer;
	}
	.lq-page-header-title-action:hover,
	.lq-page-header-title-action[aria-expanded='true'] {
		background: var(--lq-surface-hover);
		color: var(--lq-text);
	}
	.lq-page-header-title-action:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-page-header-end {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		gap: var(--lq-space-2);
	}
	/* A link action, drawn as the same small pill as LqButton's sm size. */
	.lq-page-header-action {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 12px;
		font-weight: 500;
		line-height: 1.2;
		padding: var(--lq-space-1) var(--lq-space-2);
		border: 1.5px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		color: var(--lq-text);
		background: transparent;
		text-decoration: none;
		white-space: nowrap;
	}
	.lq-page-header-action:hover {
		background: var(--lq-surface-hover);
	}
	.lq-page-header-action-primary {
		border-color: transparent;
		background: var(--lq-accent);
		color: var(--lq-on-accent);
	}
	/* As LqButton's filled accent: brightness() does not show on an ink fill, so lighten it. */
	.lq-page-header-action-primary:hover {
		background: color-mix(in srgb, var(--lq-accent) 82%, var(--lq-canvas));
	}
	.lq-page-header-action:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-page-header-toggle {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 32px;
		border: 0;
		border-radius: var(--lq-radius-pill);
		background: transparent;
		color: var(--lq-text-secondary);
		cursor: pointer;
	}
	.lq-page-header-toggle:hover {
		background: var(--lq-surface-hover);
		color: var(--lq-text);
	}
	.lq-page-header-toggle[aria-expanded='true'] {
		color: var(--lq-text);
	}
	.lq-page-header-toggle:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
</style>

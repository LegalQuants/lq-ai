<script lang="ts">
	import { IconSparkles, IconX } from '@tabler/icons-svelte';
	/**
	 * EnhancedDiffModal — tap-to-diff popover for the ✨ enhanced pill.
	 *
	 * Wave D.1 T20 follow-on (deferral B). Shown when the operator clicks
	 * the ✨ enhanced provenance pill on a user-message bubble. Side-by-side
	 * "Original" / "Enhanced" panes so the operator can eyeball what the
	 * Enhance Prompt skill changed about their typed prompt.
	 *
	 * Known limit: the original prompt is currently held in-memory by the
	 * chat shell (ChatPanel.enhancementOriginals), keyed by enhanced
	 * content. The server stores only the enhanced text on the user-message
	 * row — so after a page reload the original is no longer recoverable
	 * for a previously-sent enhanced message. We render an "original not
	 * preserved" fallback in that case. Persisting the original alongside
	 * the enhanced send is a v1.1+ candidate (would require a new column
	 * or an interaction-id back-reference into the enhance_prompt_log
	 * table); for M1 the session-scope record is sufficient because
	 * Enhance Prompt is primarily a live-composition affordance.
	 *
	 * Diff rendering is intentionally simple — two stacked text panes with
	 * `white-space: pre-wrap`. A heavier diff (LCS / inline word-highlight
	 * via `diff-match-patch`) is a v1.1+ refinement; the SBOM does not
	 * currently include that dep and adding it for a single operator
	 * inspection surface is not justified per CLAUDE.md guidance.
	 */
	import { createEventDispatcher } from 'svelte';

	export let original: string | undefined = undefined;
	export let enhanced: string;

	const dispatch = createEventDispatcher<{ close: void }>();

	function close(): void {
		dispatch('close');
	}

	function handleKey(e: KeyboardEvent): void {
		if (e.key === 'Escape') close();
	}
</script>

<svelte:window on:keydown={handleKey} />

<div
	class="diff-overlay"
	role="dialog"
	aria-modal="true"
	aria-labelledby="enhanced-diff-title"
	data-testid="enhanced-diff-modal"
	tabindex="-1"
	on:click|self={close}
	on:keydown|self={(e) => {
		if (e.key === 'Enter' || e.key === ' ') close();
	}}
>
	<div class="diff-panel">
		<header>
			<h2 id="enhanced-diff-title">
				<IconSparkles size={16} stroke={1.75} aria-hidden="true" /> Enhance Prompt — original vs. enhanced
			</h2>
			<button class="close" on:click={close} aria-label="Close" data-testid="enhanced-diff-close"
				><IconX size={16} stroke={1.75} aria-hidden="true" /></button
			>
		</header>

		<div class="cols">
			<section>
				<h3>Original</h3>
				{#if original !== undefined && original !== ''}
					<pre data-testid="enhanced-diff-original">{original}</pre>
				{:else}
					<p class="empty" data-testid="enhanced-diff-original-missing">
						Original prompt not preserved — only the enhanced version was
						committed at send time. (Earlier-session originals are not
						currently persisted server-side. v1.1+ refinement candidate.)
					</p>
				{/if}
			</section>

			<section>
				<h3>Enhanced</h3>
				<pre data-testid="enhanced-diff-enhanced">{enhanced}</pre>
			</section>
		</div>
	</div>
</div>

<style>
	.diff-overlay {
		position: fixed;
		inset: 0;
		background: color-mix(in srgb, var(--lq-scrim-ink) 55%, transparent);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 60;
	}
	.diff-panel {
		background: var(--lq-canvas);
		border-radius: var(--lq-radius-card);
		width: min(900px, 90vw);
		max-height: 80vh;
		display: flex;
		flex-direction: column;
		box-shadow:
			0 12px 32px color-mix(in srgb, var(--lq-shadow-ink) 18%, transparent),
			0 0 0 1px var(--lq-raised-edge);
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 10px 14px;
		border-bottom: 1px solid var(--lq-border);
	}
	header h2 {
		font-size: 14px;
		font-weight: 600;
		margin: 0;
		color: var(--lq-text);
	}
	.close {
		background: transparent;
		border: 0;
		font-size: 22px;
		color: var(--lq-text-tertiary);
		cursor: pointer;
		padding: 0 6px;
	}
	.cols {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
		padding: 12px 14px;
		overflow: auto;
	}
	section {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	section h3 {
		font-size: 11px;
		font-weight: 600;
		text-transform: uppercase;
		color: var(--lq-text-tertiary);
		margin: 0 0 6px 0;
		letter-spacing: 0.04em;
	}
	pre {
		font-family: var(--lq-font-mono);
		font-size: 12px;
		line-height: 1.5;
		white-space: pre-wrap;
		word-break: break-word;
		background: var(--lq-inset);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-input);
		padding: 10px;
		color: var(--lq-text);
		margin: 0;
	}
	.empty {
		font-size: 12px;
		color: var(--lq-text-tertiary);
		font-style: italic;
		background: var(--lq-inset);
		border: 1px dashed var(--lq-border);
		border-radius: var(--lq-radius-input);
		padding: 10px;
		margin: 0;
	}
	@media (max-width: 640px) {
		.cols {
			grid-template-columns: 1fr;
		}
	}
</style>

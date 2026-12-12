<script lang="ts">
	/**
	 * A link drawn as an outlined pill (interface-redesign Stage 2, P2.9:
	 * board #24's GitHub links and board #27's trust artefacts). It is a plain
	 * link, never a status: the outline is neutral and the text is the link's
	 * name. An external link opens in a new tab, says so to screen readers, and
	 * carries the external-link icon in place of the old arrow glyph.
	 */
	import { IconExternalLink } from '@tabler/icons-svelte';
	import LqText from './shared/LqText.svelte';

	export let href: string;
	export let external = false;
	/** Ids of elements that describe the link (a note beside the pills). */
	export let describedBy: string | undefined = undefined;
	export let testId: string | undefined = undefined;
</script>

<a
	{href}
	class="lq-pill-link"
	target={external ? '_blank' : undefined}
	rel={external ? 'noopener noreferrer' : undefined}
	aria-describedby={describedBy}
	data-testid={testId}
	><LqText as="span" size="13" weight="medium" leading="snug" class="lq-pill-link-text"
		><slot /></LqText
	>{#if external}<IconExternalLink
			size={14}
			stroke={1.75}
			aria-hidden="true"
		/><span class="lq-pill-link-hidden">{' (opens in a new tab)'}</span>{/if}</a
>

<style>
	.lq-pill-link {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: var(--lq-space-1);
		max-width: 100%;
		box-sizing: border-box;
		padding: var(--lq-space-1) var(--lq-space-3);
		border: 1px solid var(--lq-border);
		border-radius: var(--lq-radius-pill);
		background: transparent;
		color: var(--lq-text);
		text-decoration: none;
	}
	.lq-pill-link :global(.lq-pill-link-text) {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.lq-pill-link:hover {
		background: var(--lq-surface-hover);
	}
	.lq-pill-link:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-pill-link :global(svg) {
		flex-shrink: 0;
		color: var(--lq-text-secondary);
	}
	/* Visually hidden, still read by screen readers (the standard 1 px clip pattern). */
	.lq-pill-link-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}
</style>

<script lang="ts">
	/**
	 * "On this page": a Learn article's contents list (interface-redesign
	 * Stage 2, P2.9; proposed ADR 0045 C19, boards #23 to #26).
	 *
	 * One link per section heading, in page order, with the section being read
	 * marked (`aria-current="location"`). Following a link, by pointer or by
	 * Enter, scrolls the heading to the top of the page's scrolling area, moves
	 * focus to it and writes its fragment to the address; an address naming a
	 * section (on arrival, or changed later) goes there too.
	 *
	 * From 1280 px the list is open beside the article. Below that it is
	 * collapsed in a native disclosure above the article ("On this page",
	 * closed by default), which closes again after a link is followed. It is
	 * one `nav` named "On this page" either way.
	 *
	 * It is part of the page, not of the shell's right sidebar (see
	 * `$lib/lq-ai/onThisPage` for why); `LearnArticle.svelte` places it. The
	 * decisions live in `$lib/lq-ai/onThisPage` and are tested there.
	 */
	import { onMount, tick } from 'svelte';
	import LqText from './shared/LqText.svelte';
	import {
		WIDE_QUERY,
		goToSection,
		goToSectionFromHash,
		readingPosition,
		remainingScroll,
		sectionHref,
		shouldFollowClick,
		showSectionInAddress,
		type PageSection
	} from '../onThisPage';

	export let sections: PageSection[];
	/** The id of the element that scrolls the page (the shell's main column). */
	export let scrollRootId = 'lq-main';

	const labelId = 'lq-on-this-page-label';
	// A heading counts as reached once it is within this many pixels of the
	// top of the scrolling area (about two lines of body text).
	const THRESHOLD = 96;

	let active: string | null = sections[0]?.id ?? null;
	// The section last gone to from the list or the address (see readingPosition).
	let chosen: string | null = null;
	// Below 1280 px the list is collapsed; the server renders that form.
	let wide = typeof window !== 'undefined' && !!window.matchMedia?.(WIDE_QUERY).matches;
	let open = false;
	let nav: HTMLElement | undefined;

	onMount(() => {
		const root = document.getElementById(scrollRootId);
		const query = window.matchMedia?.(WIDE_QUERY);
		async function applyWidth() {
			const next = !!query?.matches;
			if (next === wide) return;
			const focused = document.activeElement;
			const restore = nav?.contains(focused);
			const href = focused?.getAttribute('href');
			wide = next;
			open = false;
			if (!restore) return;

			// The breakpoint replaces the focused control. Respect focus moved elsewhere.
			await tick();
			if (!nav?.isConnected || (document.activeElement !== document.body && document.activeElement !== focused)) return;
			const target = wide
				? Array.from(nav.querySelectorAll('a')).find((a) => a.getAttribute('href') === href) ??
					nav.querySelector<HTMLElement>('[aria-current="location"]') ?? nav.querySelector('a')
				: nav.querySelector('summary');
			target?.focus();
		}
		applyWidth();
		query?.addEventListener?.('change', applyWidth);

		let frame = 0;
		function measure(): void {
			frame = 0;
			const rootTop = root ? root.getBoundingClientRect().top : 0;
			const tops = sections
				.map((s) => {
					const el = document.getElementById(s.id);
					return el ? { id: s.id, top: el.getBoundingClientRect().top - rootTop } : null;
				})
				.filter((t): t is { id: string; top: number } => t !== null);
			const area = root ?? document.scrollingElement;
			const next = readingPosition({
				tops,
				viewHeight: root ? root.clientHeight : window.innerHeight,
				remaining: area ? remainingScroll(area) : 0,
				threshold: THRESHOLD,
				chosen
			});
			chosen = next.chosen;
			active = next.active ?? active;
		}
		function onScroll(): void {
			if (!frame) frame = requestAnimationFrame(measure);
		}
		function choose(id: string | null): void {
			if (!id) return;
			active = id;
			chosen = id;
		}
		function onHashChange(): void {
			choose(goToSectionFromHash(window.location.hash, sections, document));
		}
		const target: HTMLElement | Window = root ?? window;
		target.addEventListener('scroll', onScroll, { passive: true });
		window.addEventListener('resize', onScroll);
		window.addEventListener('hashchange', onHashChange);
		// Arriving at an address that names a section: go there.
		choose(goToSectionFromHash(window.location.hash, sections, document));
		measure();
		return () => {
			target.removeEventListener('scroll', onScroll);
			window.removeEventListener('resize', onScroll);
			window.removeEventListener('hashchange', onHashChange);
			query?.removeEventListener?.('change', applyWidth);
			if (frame) cancelAnimationFrame(frame);
		};
	});

	/**
	 * When the open list scrolls on its own (a long article in a short window),
	 * keep the current entry inside it. Only the list's own box scrolls, never
	 * the page, so the reading position is untouched.
	 */
	function keepCurrentInView(): void {
		// Let keyboard users browse other entries until focus leaves the list.
		if (!wide || !nav || nav.contains(document.activeElement)) return;
		const box = nav.parentElement;
		const link = nav?.querySelector<HTMLElement>('[aria-current="location"]');
		if (!box || !link || box.scrollHeight <= box.clientHeight) return;
		const top = link.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
		if (top < box.scrollTop) box.scrollTop = top;
		else if (top + link.offsetHeight > box.scrollTop + box.clientHeight) {
			box.scrollTop = top + link.offsetHeight - box.clientHeight;
		}
	}
	$: if (nav && active && wide) requestAnimationFrame(keepCurrentInView);

	async function follow(event: MouseEvent, id: string): Promise<void> {
		if (!shouldFollowClick(event)) return;
		event.preventDefault();
		if (!wide && open) {
			// Close the list first so the heading lands where the article now starts.
			open = false;
			await tick();
		}
		if (goToSection(id, document)) {
			active = id;
			chosen = id;
			showSectionInAddress(id, window.location, window.history);
		}
	}
</script>

{#snippet links()}
	<ol class="lq-on-this-page-list">
		{#each sections as section (section.id)}
			<li>
				<a
					href={sectionHref(section.id)}
					class="lq-on-this-page-link"
					aria-current={active === section.id ? 'location' : undefined}
					data-testid="lq-on-this-page-link"
					on:click={(event) => follow(event, section.id)}
					><LqText
						as="span"
						size="13"
						leading="snug"
						weight={active === section.id ? 'medium' : 'normal'}>{section.title}</LqText
					></a
				>
			</li>
		{/each}
	</ol>
{/snippet}

{#if sections.length}
	<nav
		class="lq-on-this-page"
		aria-labelledby={labelId}
		data-testid="lq-on-this-page"
		data-form={wide ? 'open' : 'collapsed'}
		bind:this={nav}
		on:focusout={() => requestAnimationFrame(keepCurrentInView)}
	>
		{#if wide}
			<LqText as="p" size="13" weight="semibold" tone="secondary" class="lq-on-this-page-title" id={labelId}
				>On this page</LqText
			>
			{@render links()}
		{:else}
			<details class="lq-on-this-page-details" bind:open>
				<summary class="lq-on-this-page-summary" id={labelId}
					><LqText as="span" size="13" weight="semibold">On this page</LqText></summary
				>
				{@render links()}
			</details>
		{/if}
	</nav>
{/if}

<style>
	.lq-on-this-page {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-2);
		min-width: 0;
	}
	.lq-on-this-page :global(.lq-on-this-page-title) {
		margin: 0;
		padding: 0 var(--lq-space-2);
	}
	.lq-on-this-page-summary {
		display: flex;
		align-items: center;
		gap: var(--lq-space-2);
		padding: var(--lq-space-1) var(--lq-space-2);
		border-radius: var(--lq-radius-list);
		color: var(--lq-text-secondary);
		cursor: pointer;
		list-style: none;
	}
	.lq-on-this-page-summary::-webkit-details-marker {
		display: none;
	}
	/* The disclosure triangle, drawn with borders so no glyph is used; 5 px is its size. */
	.lq-on-this-page-summary::before {
		content: '';
		flex-shrink: 0;
		border-left: 5px solid currentColor;
		border-top: 5px solid transparent;
		border-bottom: 5px solid transparent;
		transition: transform 120ms ease;
	}
	.lq-on-this-page-details[open] > .lq-on-this-page-summary::before {
		transform: rotate(90deg);
	}
	.lq-on-this-page-summary:hover {
		background: var(--lq-surface-hover);
		color: var(--lq-text);
	}
	.lq-on-this-page-summary:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-on-this-page-details[open] > .lq-on-this-page-list {
		margin-top: var(--lq-space-2);
	}
	.lq-on-this-page-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		/* 1 px: keeps two shaded rows (hover and current) apart, as on board #23. */
		gap: 1px;
	}
	.lq-on-this-page-link {
		display: block;
		padding: var(--lq-space-1) var(--lq-space-2);
		border-radius: var(--lq-radius-list);
		color: var(--lq-text-secondary);
		text-decoration: none;
		overflow-wrap: anywhere;
	}
	.lq-on-this-page-link:hover {
		background: var(--lq-surface-hover);
		color: var(--lq-text);
	}
	.lq-on-this-page-link[aria-current='location'] {
		background: var(--lq-selected);
		color: var(--lq-text);
	}
	.lq-on-this-page-link:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	@media (prefers-reduced-motion: reduce) {
		.lq-on-this-page-summary::before {
			transition: none;
		}
	}
</style>

<script lang="ts">
	/**
	 * "On this page": a Learn article's contents list (interface-redesign
	 * Stage 2, P2.9; proposed ADR 0045 C19, boards #23 to #26).
	 *
	 * One link per section heading, in page order, with the section being read
	 * marked (`aria-current="location"`). Following a link, by pointer or by
	 * Enter, scrolls the heading to the top of the page's scrolling area and
	 * moves focus to it (`goToSection`), so reading continues from there.
	 *
	 * It is part of the page, not of the shell's right sidebar (see
	 * `$lib/lq-ai/onThisPage` for why); `LearnArticle.svelte` places it.
	 */
	import { onMount } from 'svelte';
	import {
		activeSectionId,
		goToSection,
		scrolledToEnd,
		sectionFromHash,
		sectionHref,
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
	// The section last gone to from this list; kept while the page sits at its end.
	let chosen: string | null = null;

	onMount(() => {
		const root = document.getElementById(scrollRootId);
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
			const atEnd = area ? scrolledToEnd(area) : false;
			if (!atEnd) chosen = null;
			active = activeSectionId(tops, THRESHOLD, atEnd, chosen) ?? active;
		}
		function onScroll(): void {
			if (!frame) frame = requestAnimationFrame(measure);
		}
		const target: HTMLElement | Window = root ?? window;
		target.addEventListener('scroll', onScroll, { passive: true });
		window.addEventListener('resize', onScroll);
		// Arriving at an address that names a section: go there.
		const fromHash = sectionFromHash(window.location.hash, sections);
		if (fromHash && goToSection(fromHash, document)) {
			active = fromHash;
			chosen = fromHash;
		}
		measure();
		return () => {
			target.removeEventListener('scroll', onScroll);
			window.removeEventListener('resize', onScroll);
			if (frame) cancelAnimationFrame(frame);
		};
	});

	let nav: HTMLElement | undefined;

	/**
	 * When the list scrolls on its own (a long article in a short window), keep
	 * the current entry inside it. Only the list's own box scrolls, never the
	 * page, so reading position is untouched.
	 */
	function keepCurrentInView(): void {
		const box = nav?.parentElement;
		const link = nav?.querySelector<HTMLElement>('[aria-current="location"]');
		if (!box || !link || box.scrollHeight <= box.clientHeight) return;
		const top = link.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
		if (top < box.scrollTop) box.scrollTop = top;
		else if (top + link.offsetHeight > box.scrollTop + box.clientHeight) {
			box.scrollTop = top + link.offsetHeight - box.clientHeight;
		}
	}
	$: if (nav && active) requestAnimationFrame(keepCurrentInView);

	function follow(event: MouseEvent, id: string): void {
		// Modified clicks (new tab, new window) keep the browser's behaviour.
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
			return;
		}
		if (goToSection(id, document)) {
			event.preventDefault();
			active = id;
			chosen = id;
		}
	}
</script>

{#if sections.length}
	<nav
		class="lq-on-this-page"
		aria-labelledby={labelId}
		data-testid="lq-on-this-page"
		bind:this={nav}
	>
		<p class="lq-on-this-page-title" id={labelId}>On this page</p>
		<ol class="lq-on-this-page-list">
			{#each sections as section (section.id)}
				<li>
					<a
						href={sectionHref(section.id)}
						class="lq-on-this-page-link"
						aria-current={active === section.id ? 'location' : undefined}
						data-testid="lq-on-this-page-link"
						on:click={(event) => follow(event, section.id)}>{section.title}</a
					>
				</li>
			{/each}
		</ol>
	</nav>
{/if}

<style>
	.lq-on-this-page {
		display: flex;
		flex-direction: column;
		gap: var(--lq-space-2);
		min-width: 0;
	}
	.lq-on-this-page-title {
		margin: 0;
		padding: 0 var(--lq-space-2);
		font-size: 13px;
		font-weight: 600;
		color: var(--lq-text-secondary);
	}
	.lq-on-this-page-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		/* 1 px: keeps two selected-looking rows (hover and current) apart, as on board #23. */
		gap: 1px;
	}
	.lq-on-this-page-link {
		display: block;
		padding: var(--lq-space-1) var(--lq-space-2);
		border-radius: var(--lq-radius-list);
		font-size: 13px;
		line-height: 1.4;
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
		font-weight: 500;
	}
	.lq-on-this-page-link:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
</style>

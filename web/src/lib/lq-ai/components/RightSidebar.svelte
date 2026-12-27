<script lang="ts">
	/**
	 * The contextual right sidebar of the redesigned LQ.AI shell
	 * (interface-redesign work plan, Annex B P1.4; proposed ADR 0045 C6, C19),
	 * rendered by `routes/lq-ai/+layout.svelte` on signed-in routes.
	 *
	 * It shows what the current page published (`$lib/lq-ai/rightSidebar`):
	 * one shared frame (a 340 px column with a heading row and a close button)
	 * around the page's own component. It is absent when nothing is published
	 * and when the person closed it, so the middle column widens. Below
	 * 1280 px it is a modal sheet. Escape or the close button closes it
	 * and returns focus to the opener or the header toggle.
	 *
	 * Shell content (the notification list, P1.3b) can show over the page's
	 * own (`showRightSidebarOverlay`). Closing it only dismisses it, returning
	 * focus to the control that opened it; the page's content and remembered
	 * state come back untouched. Moving to another page dismisses it too.
	 *
	 * A list page's selected item (`PageShell.select`) shows over the page's
	 * own content, only at the location (path and query) it was selected on,
	 * and is dropped when the location changes. Closing the sidebar while it
	 * shows clears the selection without remembering "closed" for the page
	 * (S2-1).
	 */
	import { onMount, tick } from 'svelte';
	import { IconX } from '@tabler/icons-svelte';
	import {
		RIGHT_SIDEBAR_ID,
		NARROW_QUERY,
		clearRightSidebarOverlay,
		closeRightSidebar,
		dropStaleRightSidebarItem,
		focusRightSidebarOpener,
		handleRightSidebarKeydown,
		keepFocusAcrossResize,
		rightSidebarContent,
		rightSidebarLocation,
		rightSidebarMode,
		rightSidebarNarrow,
		rightSidebarOpen,
		rightSidebarOverlayLabel,
		rightSidebarSelected,
		sheetInertTargets,
		sheetTabTarget,
		SHEET_TABBABLE_SELECTOR,
		applySheetInert,
		shownRightSidebarContent,
		syncRightSidebarForPage
	} from '../rightSidebar';

	/** The current page; the open or closed state is remembered per page. */
	export let pathname: string;
	/** The query string; a selected item belongs to the path plus the query. */
	export let search = '';

	$: location = rightSidebarLocation(pathname, search);

	onMount(() => {
		const query = window.matchMedia?.(NARROW_QUERY);
		const apply = () =>
			keepFocusAcrossResize(location, () => rightSidebarNarrow.set(!!query?.matches), tick);
		apply();
		query?.addEventListener?.('change', apply);
		return () => query?.removeEventListener?.('change', apply);
	});

	// A shell overlay belongs to the page it was opened on.
	let overlayPage = pathname;
	$: if (pathname !== overlayPage) {
		overlayPage = pathname;
		clearRightSidebarOverlay();
	}

	// A selected item belongs to the location it was selected at: moving
	// anywhere else (another query of the same route too) drops it, so coming
	// back does not bring a stale selection back. Before the sync, so a new
	// path's remembered state wins.
	$: dropStaleRightSidebarItem(location);

	$: syncRightSidebarForPage(pathname, $rightSidebarNarrow);

	$: content = shownRightSidebarContent(
		location,
		$rightSidebarContent,
		$rightSidebarOverlayLabel,
		$rightSidebarSelected
	);

	$: mode = rightSidebarMode({
		hasContent: !!content,
		open: $rightSidebarOverlayLabel !== null || $rightSidebarOpen,
		narrow: $rightSidebarNarrow
	});

	let sheetOpener: HTMLElement | null = null;
	let closing = false;

	async function close(): Promise<void> {
		if (closing) return;
		closing = true;
		const fallback = sheetOpener;
		const closed = closeRightSidebar(pathname, $rightSidebarNarrow, undefined, location);
		await tick();
		closing = false;
		const target = closed.opener?.isConnected ? closed.opener : fallback;
		if (target?.isConnected) target.focus();
		else focusRightSidebarOpener();
	}

	function onKeydown(event: KeyboardEvent): void {
		handleRightSidebarKeydown(event, close);
	}

	/**
	 * Sheet mode only: the sheet covers the page, so it is a modal dialog.
	 * While it shows, the rest of the shell is inert (no Tab, click or
	 * screen-reader reach into the hidden page), focus moves into it, and when
	 * it closes focus returns to the control that was focused before it
	 * opened. Tab and Shift+Tab wrap inside it (inertness alone would let them
	 * reach the root layout's skip link or the browser's controls). Turning
	 * sheet mode off by widening the window only lifts the inertness. Wide
	 * screens are untouched.
	 */
	function sheetModal(node: HTMLElement, active: boolean) {
		let undo: (() => void) | null = null;
		let region: HTMLElement | null = null;

		// The controls Tab can reach while the sheet is modal: the sheet's and
		// those of anything kept live over it, in document order.
		function tabbables(): HTMLElement[] {
			if (!region) return [];
			return Array.from(region.querySelectorAll<HTMLElement>(SHEET_TABBABLE_SELECTOR)).filter(
				(el) =>
					el.tabIndex >= 0 &&
					!(el as HTMLButtonElement).disabled &&
					!el.closest('[inert]') &&
					el.getClientRects().length > 0 &&
					!(
						el instanceof HTMLInputElement &&
						el.type === 'radio' &&
						!el.checked &&
						!!el.name &&
						!!region?.querySelector(`input[type="radio"][name="${CSS.escape(el.name)}"]:checked`)
					)
			);
		}

		// Keep Tab and Shift+Tab inside the dialog (sheetTabTarget).
		function onTab(event: KeyboardEvent): void {
			if (event.key !== 'Tab' || event.defaultPrevented || !region) return;
			const focused = document.activeElement as HTMLElement | null;
			const onPage = !focused || focused === document.body;
			// Focus somewhere else (a menu shown in <body>) handles its own Tab.
			if (!onPage && !region.contains(focused)) return;
			const list = tabbables();
			const target = sheetTabTarget(list, onPage ? null : focused, event.shiftKey);
			if (target) {
				event.preventDefault();
				target.focus();
			} else if (list.length === 0) {
				event.preventDefault();
			}
		}

		function on(): void {
			if (undo || !node.parentElement) return;
			const focused = document.activeElement as HTMLElement | null;
			sheetOpener =
				focused && focused !== document.body && !node.contains(focused) ? focused : null;
			undo = applySheetInert(
				sheetInertTargets(Array.from(node.parentElement.children) as HTMLElement[], node)
			);
			region = node.parentElement;
			document.addEventListener('keydown', onTab);
			if (!node.contains(document.activeElement)) {
				node.querySelector<HTMLElement>('[data-right-sidebar-close]')?.focus();
			}
		}
		function off(returnFocus: boolean): void {
			if (!undo) return;
			document.removeEventListener('keydown', onTab);
			region = null;
			undo();
			undo = null;
			// Explicit closes restore focus after tick, once inertness has lifted.
			if (returnFocus && !closing && sheetOpener?.isConnected) sheetOpener.focus();
			sheetOpener = null;
		}
		if (active) on();
		return {
			update(next: boolean) {
				if (next) on();
				else off(false);
			},
			destroy() {
				off(true);
			}
		};
	}
</script>

{#if (mode === 'open' || mode === 'sheet') && content}
	<!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
	<aside
		id={RIGHT_SIDEBAR_ID}
		class="lq-right-sidebar"
		class:lq-right-sidebar-sheet={mode === 'sheet'}
		role={mode === 'sheet' ? 'dialog' : undefined}
		aria-modal={mode === 'sheet' ? 'true' : undefined}
		aria-label={content.label}
		use:sheetModal={mode === 'sheet'}
		data-testid="lq-right-sidebar"
		data-mode={mode}
		on:keydown={onKeydown}
	>
		<div class="lq-right-sidebar-head">
			<h2 class="lq-right-sidebar-title">{content.label}</h2>
			<button
				type="button"
				class="lq-right-sidebar-close"
				aria-label={`Close ${content.label.toLowerCase()}`}
				title="Close"
				data-right-sidebar-close
				data-testid="lq-right-sidebar-close"
				on:click={close}
			>
				<IconX size={16} aria-hidden="true" />
			</button>
		</div>
		<div class="lq-right-sidebar-body">
			<svelte:component this={content.component} {...content.props} />
		</div>
	</aside>
{/if}

<style>
	.lq-right-sidebar {
		width: 340px;
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
		background: var(--lq-inset);
		border-left: 1px solid var(--lq-border);
		color: var(--lq-text);
	}
	.lq-right-sidebar-head {
		height: 52px;
		flex-shrink: 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--lq-space-2);
		padding: 0 var(--lq-space-2) 0 var(--lq-space-4);
		border-bottom: 1px solid var(--lq-border);
	}
	.lq-right-sidebar-title {
		margin: 0;
		font-size: 13px;
		font-weight: 600;
		/* Secondary, not tertiary: tertiary fails 4.5:1 at this size on --lq-inset. */
		color: var(--lq-text-secondary);
	}
	.lq-right-sidebar-close {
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
	.lq-right-sidebar-close:hover {
		background: var(--lq-surface-hover);
		color: var(--lq-text);
	}
	.lq-right-sidebar-close:focus-visible {
		outline: 2px solid var(--lq-accent);
		outline-offset: 2px;
	}
	.lq-right-sidebar-body {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
	}
	/* Narrow screens: a sheet over the page, from the right edge. */
	.lq-right-sidebar-sheet {
		position: fixed;
		top: 0;
		right: 0;
		bottom: 0;
		z-index: 40;
		width: min(340px, 100vw);
		border-left: 1px solid var(--lq-border);
	}
</style>

/**
 * The contextual right sidebar and the page header of the redesigned LQ.AI
 * shell (interface-redesign work plan, Annex B P1.4; proposed ADR 0045, C6,
 * C14, C19).
 *
 * The layout hosts both: a header over the main column only, and a right
 * column beside it. A page fills them by publishing what it has open
 * (`publishShellContext`) and clears them when it goes away. With nothing
 * published the header and the sidebar are absent, so the middle column
 * widens.
 *
 * Any page can publish its header (title, breadcrumb, actions) with
 * `usePageShell`, which clears it when the page is destroyed; a list page can
 * also show its selected row's details in the sidebar (`PageShell.select`),
 * which shows only on the page it was selected on (Stage 2, S2-1).
 *
 * The sidebar's open or closed state is remembered per page (pathname) in
 * one JSON map under `localStorage['lq-ai.right-sidebar']`. Every storage
 * access is guarded: server-side
 * rendering, blocked site data or a corrupt value fall back to the default
 * (open), and a failed write is ignored. On narrow screens the sidebar is a
 * sheet over the page: it starts closed and its state is not remembered.
 */
import { onDestroy } from 'svelte';
import { derived, get, writable } from 'svelte/store';

export const RIGHT_SIDEBAR_STORAGE_KEY = 'lq-ai.right-sidebar';
/** The sidebar element's id; the header's toggle points at it. */
export const RIGHT_SIDEBAR_ID = 'lq-right-sidebar';
/** Below this width the sidebar is a sheet (the same breakpoint as CompactPanel). */
export const NARROW_QUERY = '(max-width: 1279px)';

/** One step of the header's breadcrumb, shown as a link before the title. */
export interface PageHeaderCrumb {
	label: string;
	href: string;
}

/**
 * One action at the header's right end, before the sidebar toggle. It is a
 * link when it has an `href`, otherwise a button calling `onSelect`.
 * `primary` is the filled accent pill; `secondary` (the default) is outlined.
 */
export interface PageHeaderAction {
	label: string;
	href?: string;
	onSelect?: () => void;
	variant?: 'primary' | 'secondary';
	disabled?: boolean;
	testId?: string;
}

/**
 * What the page header shows: the title (the page's one `h1`), an optional
 * breadcrumb before it ("parent / title") and optional actions after it.
 */
export interface PageHeaderContent {
	title: string;
	breadcrumb?: PageHeaderCrumb[];
	actions?: PageHeaderAction[];
}

/**
 * What the right sidebar shows: a label (its accessible name and heading)
 * and one component with its props. The component is the page's own, so the
 * sidebar stays one shared shell around it.
 */
export interface RightSidebarContent {
	label: string;
	// A Svelte component; typed loosely because legacy and runes components differ.
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	component: any;
	props: Record<string, unknown>;
}

interface Owned<T> {
	owner: symbol;
	value: T;
}

interface Overlay {
	value: RightSidebarContent;
	/** The control that opened it; focus returns there when it closes. */
	opener: HTMLElement | null;
}

const headerStore = writable<Owned<PageHeaderContent> | null>(null);
const sidebarStore = writable<Owned<RightSidebarContent> | null>(null);
/**
 * Shell-level content shown over the page's own (the notification list,
 * opened from the left sidebar). While it is set the sidebar shows it, open,
 * whatever the page published or the person chose for the page; clearing it
 * brings the page's content and remembered state back untouched.
 */
const overlayStore = writable<Overlay | null>(null);

export const pageHeaderContent = {
	subscribe: (run: (v: PageHeaderContent | null) => void) =>
		headerStore.subscribe((o) => run(o?.value ?? null))
};
const shownContent = derived(
	[overlayStore, sidebarStore],
	([overlay, page]) => overlay?.value ?? page?.value ?? null
);
/** What the sidebar shows: the shell overlay when set, else the page's content. */
export const rightSidebarContent = { subscribe: shownContent.subscribe };
/** The label of the shell overlay being shown, or null when the page's content shows. */
export const rightSidebarOverlayLabel = derived(
	overlayStore,
	(overlay) => overlay?.value.label ?? null
);

/** Show shell content over the page's own; `opener` gets focus back on close. */
export function showRightSidebarOverlay(
	content: RightSidebarContent,
	opener: HTMLElement | null = null
): void {
	overlayStore.set({ value: content, opener });
}

/**
 * Clear the shell overlay, if any. Returns the element that opened it so the
 * caller can return focus there; nothing is written to storage.
 */
export function clearRightSidebarOverlay(): HTMLElement | null {
	const overlay = get(overlayStore);
	if (!overlay) return null;
	overlayStore.set(null);
	return overlay.opener;
}

/**
 * Close what the sidebar shows. A shell overlay is only dismissed (the page's
 * own state is neither changed nor remembered); otherwise the page's sidebar
 * closes and, on a wide screen, that is remembered for the page.
 */
export function closeRightSidebar(
	page: string,
	narrow: boolean,
	getStorage: GetStorage = defaultStorage
): { overlay: boolean; opener: HTMLElement | null } {
	if (get(overlayStore)) return { overlay: true, opener: clearRightSidebarOverlay() };
	setRightSidebarOpen(page, false, narrow, getStorage);
	return { overlay: false, opener: null };
}
/** Whether the sidebar is open on the current page (absent content wins). */
export const rightSidebarOpen = writable(true);
/** Whether the viewport is narrow, so the sidebar is a sheet. */
export const rightSidebarNarrow = writable(false);

/**
 * Publish the page's header and sidebar content. `owner` is the publishing
 * component's own symbol, so a page that is already going away cannot clear
 * what the next page published.
 */
export function publishShellContext(
	owner: symbol,
	header: PageHeaderContent | null,
	sidebar: RightSidebarContent | null
): void {
	headerStore.set(header ? { owner, value: header } : null);
	sidebarStore.set(sidebar ? { owner, value: sidebar } : null);
}

/** Clear what `owner` published; anything another owner published stays. */
export function clearShellContext(owner: symbol): void {
	if (get(headerStore)?.owner === owner) headerStore.set(null);
	if (get(sidebarStore)?.owner === owner) sidebarStore.set(null);
	if (get(selectedStore)?.owner === owner) selectedStore.set(null);
}

/**
 * Publish the page header only, leaving the right sidebar's page content as
 * it is. A null header clears it only if `owner` published it.
 */
export function setPageHeader(owner: symbol, header: PageHeaderContent | null): void {
	if (header) headerStore.set({ owner, value: header });
	else if (get(headerStore)?.owner === owner) headerStore.set(null);
}

/**
 * The selected item: what a list page shows in the right sidebar for the row
 * the person picked. It belongs to the page (pathname) it was selected on and
 * shows only there, so it cannot follow the person to another route even if
 * the page forgets to clear it.
 */
interface Selected {
	owner: symbol;
	page: string;
	value: RightSidebarContent;
}
const selectedStore = writable<Selected | null>(null);

/** The selected item and the page it belongs to, or null. */
export const rightSidebarSelected = {
	subscribe: (run: (v: { page: string; value: RightSidebarContent } | null) => void) =>
		selectedStore.subscribe((s) => run(s ? { page: s.page, value: s.value } : null))
};

/**
 * Show `content` in the right sidebar for the item selected on `page`, and
 * open the sidebar (without remembering it) so the choice is visible.
 */
export function selectRightSidebarItem(
	owner: symbol,
	page: string,
	content: RightSidebarContent
): void {
	selectedStore.set({ owner, page, value: content });
	revealRightSidebar();
}

/** Clear the selected item if `owner` selected it. */
export function clearRightSidebarItem(owner: symbol): void {
	if (get(selectedStore)?.owner === owner) selectedStore.set(null);
}

/**
 * What the sidebar shows on `pathname`: a shell overlay first, then the item
 * selected on this page, then the page's own content.
 */
export function shownRightSidebarContent(
	pathname: string,
	shown: RightSidebarContent | null,
	overlayLabel: string | null,
	selected: { page: string; value: RightSidebarContent } | null
): RightSidebarContent | null {
	if (overlayLabel !== null) return shown;
	if (selected && selected.page === pathname) return selected.value;
	return shown;
}

/** What `usePageShell` gives a page. */
export interface PageShell {
	/** Replace the header (call it from `$:` for a title that loads). */
	header(header: PageHeaderContent | null): void;
	/** Show the selected row's details in the right sidebar on `page`. */
	select(page: string, content: RightSidebarContent): void;
	/** Clear the selected row's details. */
	clearSelection(): void;
	/** Clear everything this page published. */
	clear(): void;
}

/**
 * The page side of the header contract without lifecycle hooks (testable on
 * its own). `usePageShell` adds the clearing on destroy.
 */
export function createPageShell(
	header: PageHeaderContent | null = null,
	owner: symbol = Symbol('page')
): PageShell {
	if (header) setPageHeader(owner, header);
	return {
		header: (next) => setPageHeader(owner, next),
		select: (page, content) => selectRightSidebarItem(owner, page, content),
		clearSelection: () => clearRightSidebarItem(owner),
		clear: () => clearShellContext(owner)
	};
}

/**
 * Publish a page's header for as long as the page is mounted. Call it once
 * while the component initialises: it publishes at once (so the header is in
 * the first frame, with no row collapsing on navigation) and clears what this
 * page published when it is destroyed, so a page cannot leak its header or its
 * selected item into the next route. Clearing is owner-guarded: the next page,
 * which initialises before this one is destroyed, keeps what it published.
 */
export function usePageShell(header: PageHeaderContent | null = null): PageShell {
	const shell = createPageShell(header);
	onDestroy(shell.clear);
	return shell;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
type GetStorage = () => StorageLike | undefined;

const defaultStorage: GetStorage = () =>
	typeof window === 'undefined' ? undefined : window.localStorage;

function readMap(getStorage: GetStorage): Record<string, boolean> {
	try {
		const raw = getStorage()?.getItem(RIGHT_SIDEBAR_STORAGE_KEY);
		if (!raw) return {};
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
		return parsed as Record<string, boolean>;
	} catch {
		return {};
	}
}

/** The remembered state for a page: open unless the person closed it there. */
export function readRightSidebarOpen(
	page: string,
	getStorage: GetStorage = defaultStorage
): boolean {
	return readMap(getStorage)[page] !== false;
}

/** Remember the state for a page. A failed write is ignored. */
export function writeRightSidebarOpen(
	page: string,
	open: boolean,
	getStorage: GetStorage = defaultStorage
): void {
	try {
		const store = getStorage();
		if (!store) return;
		const map = readMap(getStorage);
		map[page] = open;
		store.setItem(RIGHT_SIDEBAR_STORAGE_KEY, JSON.stringify(map));
	} catch {
		// Storage blocked or full: the state is simply not remembered.
	}
}

/** On a narrow screen the sheet starts closed; otherwise the remembered state. */
export function initialRightSidebarOpen(remembered: boolean, narrow: boolean): boolean {
	return remembered && !narrow;
}

export type RightSidebarMode = 'absent' | 'closed' | 'open' | 'sheet';

/**
 * How the sidebar renders: absent with nothing to show, closed when the
 * person closed it (both leave the middle column the full width), a column
 * when open, a sheet over the page when open on a narrow screen.
 */
export function rightSidebarMode(state: {
	hasContent: boolean;
	open: boolean;
	narrow: boolean;
}): RightSidebarMode {
	if (!state.hasContent) return 'absent';
	if (!state.open) return 'closed';
	return state.narrow ? 'sheet' : 'open';
}

/** Load the page's state into the open store (on page change or resize). */
export function syncRightSidebarForPage(
	page: string,
	narrow: boolean,
	getStorage: GetStorage = defaultStorage
): void {
	rightSidebarOpen.set(initialRightSidebarOpen(readRightSidebarOpen(page, getStorage), narrow));
}

/** Open or close it; remembered for the page except on a narrow screen. */
export function setRightSidebarOpen(
	page: string,
	open: boolean,
	narrow: boolean,
	getStorage: GetStorage = defaultStorage
): void {
	rightSidebarOpen.set(open);
	if (!narrow) writeRightSidebarOpen(page, open, getStorage);
}

/** Open it without remembering (a control inside the page asked to show something there). */
export function revealRightSidebar(): void {
	rightSidebarOpen.set(true);
}

/** Escape closes the sidebar. Returns true when the key was handled. */
export function handleRightSidebarKeydown(
	event: Pick<KeyboardEvent, 'key' | 'defaultPrevented'> & { preventDefault(): void },
	close: () => void
): boolean {
	if (event.key !== 'Escape' || event.defaultPrevented) return false;
	event.preventDefault();
	close();
	return true;
}

type FocusDoc = Pick<Document, 'querySelector'> | undefined;
const defaultDoc = (): FocusDoc => (typeof document === 'undefined' ? undefined : document);

/** Return focus to the control that opens the sidebar (the header's toggle). */
export function focusRightSidebarOpener(doc: FocusDoc = defaultDoc()): boolean {
	const opener = doc?.querySelector<HTMLElement>(`[aria-controls="${RIGHT_SIDEBAR_ID}"]`);
	if (!opener) return false;
	opener.focus();
	return true;
}

/** Move focus into the sidebar (its close button) after it opens. */
export function focusRightSidebar(doc: FocusDoc = defaultDoc()): boolean {
	const close = doc?.querySelector<HTMLElement>(`#${RIGHT_SIDEBAR_ID} [data-right-sidebar-close]`);
	if (!close) return false;
	close.focus();
	return true;
}

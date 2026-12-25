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
 * `usePageShell`, which clears it when the page is destroyed. Header
 * publishers form a stack keyed by owner: the newest shows, and when it
 * clears the one before it (a layout's title) shows again. A list page can
 * also show its selected row's details in the sidebar (`PageShell.select`),
 * which shows only at the location (path and query) it was selected on and
 * is dropped when the location changes (Stage 2, S2-1).
 *
 * `publishShellContext`, chat's path, is deliberately the one writer without
 * an owner guard: publishing a null header empties the whole header stack.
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
/** Below this width the sidebar is a sheet (the shell's one narrow breakpoint). */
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
export type PageHeaderAction = {
	label: string;
	variant?: 'primary' | 'secondary';
	disabled?: boolean;
	testId?: string;
} & (
	| { href: string; onSelect?: never }
	| { href?: never; onSelect: () => void }
	| { disabled: true; href?: never; onSelect?: never }
);

/**
 * A small round control right after the title, drawn as a chevron (the chat's
 * "Rename this chat", C18). It opens something the page owns: `expanded` says
 * whether it is showing, and `controls` names that element's id, set only while
 * the element is in the page.
 */
export interface PageHeaderTitleAction {
	label: string;
	onSelect: () => void;
	controls?: string;
	expanded?: boolean;
	testId?: string;
}

/**
 * What the page header shows: the title (the page's one `h1`), an optional
 * breadcrumb before it ("parent / title"), an optional control right after the
 * title and optional actions at the right end.
 */
export interface PageHeaderContent {
	title: string;
	breadcrumb?: PageHeaderCrumb[];
	titleAction?: PageHeaderTitleAction;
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

/**
 * The header's publishers, oldest first. The newest one shows; when it
 * clears, the one before it (a layout's title, say) shows again.
 */
const headerStack = writable<Owned<PageHeaderContent>[]>([]);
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
		headerStack.subscribe((stack) => run(stack.at(-1)?.value ?? null))
};

/** Put `owner`'s header on the stack: updated in place if it is there, else on top. */
function pushHeader(owner: symbol, header: PageHeaderContent): void {
	headerStack.update((stack) => {
		const at = stack.findIndex((o) => o.owner === owner);
		if (at === -1) return [...stack, { owner, value: header }];
		const next = stack.slice();
		next[at] = { owner, value: header };
		return next;
	});
}

/** Take `owner`'s header off the stack, wherever it is. */
function dropHeader(owner: symbol): void {
	headerStack.update((stack) =>
		stack.some((o) => o.owner === owner) ? stack.filter((o) => o.owner !== owner) : stack
	);
}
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
 * own state is neither changed nor remembered). A selected item showing at
 * `location` is cleared, restoring standing content to its previous state
 * without writing a preference. Otherwise the sidebar closes and, on a
 * wide screen, that is remembered for the page.
 */
export function closeRightSidebar(
	page: string,
	narrow: boolean,
	getStorage: GetStorage = defaultStorage,
	location: string = page
): { overlay: boolean; opener: HTMLElement | null } {
	if (get(overlayStore)) return { overlay: true, opener: clearRightSidebarOverlay() };
	const selected = get(selectedStore);
	if (selected?.page === location) {
		selectedStore.set(null);
		// ADR 0045 interim rule for closing a selection over standing content.
		rightSidebarOpen.set(!!get(sidebarStore) && selected.openBefore);
		return { overlay: false, opener: selected.opener };
	}
	setRightSidebarOpen(page, false, narrow, getStorage);
	return { overlay: false, opener: null };
}
/** Whether the sidebar is open on the current page (absent content wins). */
export const rightSidebarOpen = writable(true);
/** Whether the viewport is narrow, so the sidebar is a sheet. */
export const rightSidebarNarrow = writable(false);

/**
 * Publish the page's header and sidebar content: chat's path (ChatPanel).
 *
 * Deliberately the one writer without an owner guard: a null header clears
 * the whole header stack and a null sidebar clears the sidebar content,
 * whoever published them. Chat relies on that to empty the header when no
 * chat is open. Every other publisher goes through `setPageHeader` /
 * `usePageShell`, which only ever touch their own entry.
 */
export function publishShellContext(
	owner: symbol,
	header: PageHeaderContent | null,
	sidebar: RightSidebarContent | null
): void {
	if (header) pushHeader(owner, header);
	else headerStack.set([]);
	sidebarStore.set(sidebar ? { owner, value: sidebar } : null);
}

/** Clear what `owner` published; anything another owner published stays. */
export function clearShellContext(owner: symbol): void {
	dropHeader(owner);
	if (get(sidebarStore)?.owner === owner) sidebarStore.set(null);
	// The page is going away: drop its selection without touching the open
	// state, which by now belongs to the next page.
	if (get(selectedStore)?.owner === owner) selectedStore.set(null);
}

/**
 * Publish the page header only, leaving the right sidebar's page content as
 * it is. The newest publisher's header shows; a null header takes only
 * `owner`'s own entry off the stack, so an earlier publisher shows again.
 */
export function setPageHeader(owner: symbol, header: PageHeaderContent | null): void {
	if (header) pushHeader(owner, header);
	else dropHeader(owner);
}

/** The key a selected item belongs to: the path and the query string. */
export function rightSidebarLocation(pathname: string, search = ''): string {
	return pathname + search;
}

/**
 * The selected item: what a list page shows in the right sidebar for the row
 * the person picked. It belongs to the location (path plus query) it was
 * selected on and shows only there; the sidebar drops it as soon as the
 * location changes (`dropStaleRightSidebarItem`), so coming back to the same
 * address does not bring a stale selection back.
 */
interface Selected {
	owner: symbol;
	page: string;
	value: RightSidebarContent;
	/** Whether the sidebar was open before the selection opened it. */
	openBefore: boolean;
	opener: HTMLElement | null;
}
const selectedStore = writable<Selected | null>(null);

/** The selected item and the location it belongs to, or null. */
export const rightSidebarSelected = {
	subscribe: (run: (v: { page: string; value: RightSidebarContent } | null) => void) =>
		selectedStore.subscribe((s) => run(s ? { page: s.page, value: s.value } : null))
};

/**
 * Show `content` in the right sidebar for the item selected at `location`
 * (`rightSidebarLocation`), and open the sidebar (without remembering it) so
 * the choice is visible. Replacing a selection keeps the state from before
 * the first one.
 */
export function selectRightSidebarItem(
	owner: symbol,
	location: string,
	content: RightSidebarContent,
	opener: HTMLElement | null = null
): void {
	const previous = get(selectedStore);
	const openBefore = previous?.page === location ? previous.openBefore : get(rightSidebarOpen);
	clearRightSidebarOverlay();
	selectedStore.set({ owner, page: location, value: content, openBefore, opener });
	revealRightSidebar();
}

/**
 * Clear the selected item if `owner` selected it, and put the sidebar back
 * in the state it had before the selection opened it.
 */
export function clearRightSidebarItem(owner: symbol): void {
	const selected = get(selectedStore);
	if (selected?.owner !== owner) return;
	selectedStore.set(null);
	rightSidebarOpen.set(selected.openBefore);
}

/**
 * Drop a selected item that belongs to another location (the person moved
 * on, even to another query of the same route). Returns true if one was
 * dropped. The open state goes back to what it was before the selection; on
 * a new path the sidebar then loads that page's remembered state over it.
 */
export function dropStaleRightSidebarItem(location: string): boolean {
	const selected = get(selectedStore);
	if (!selected || selected.page === location) return false;
	selectedStore.set(null);
	rightSidebarOpen.set(selected.openBefore);
	return true;
}

/**
 * What the sidebar shows at `location`: a shell overlay first, then the item
 * selected there, then the page's own content.
 */
export function shownRightSidebarContent(
	location: string,
	shown: RightSidebarContent | null,
	overlayLabel: string | null,
	selected: { page: string; value: RightSidebarContent } | null
): RightSidebarContent | null {
	if (overlayLabel !== null) return shown;
	if (selected && selected.page === location) return selected.value;
	return shown;
}

/** What `usePageShell` gives a page. */
export interface PageShell {
	/** Replace the header (call it from `$:` for a title that loads). */
	header(header: PageHeaderContent | null): void;
	/**
	 * Show the selected row's details in the right sidebar at `location`
	 * (`rightSidebarLocation(url.pathname, url.search)`).
	 * Pass the row control for focus return on dismissal. Pages that recreate
	 * rows should instead restore focus by key after the next tick.
	 */
	select(location: string, content: RightSidebarContent, opener?: HTMLElement | null): void;
	/** Refresh the same row after verifying its key, without opening it or moving focus. */
	refreshSelection(location: string, content: RightSidebarContent): void;
	/** Clear the selected row's details; the sidebar returns to its state before. */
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
		select: (location, content, opener) => selectRightSidebarItem(owner, location, content, opener),
		refreshSelection(location, value) {
			const selected = get(selectedStore);
			if (selected?.owner !== owner || selected.page !== location) return;
			selectedStore.set({ ...selected, value });
		},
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

/**
 * In sheet mode (narrow screens) the sidebar covers the page, so it is a modal
 * dialog: the rest of the shell is made `inert` while it shows. These are the
 * elements to make inert: the sheet's siblings, except the sheet itself and
 * anything that must stay reachable over it (an alert or another dialog, such
 * as the session-timeout warning). Wide screens never call this.
 */
export function sheetInertTargets<T extends { getAttribute(name: string): string | null }>(
	siblings: Iterable<T>,
	sheet: T
): T[] {
	const keep = new Set(['alert', 'alertdialog', 'dialog']);
	return [...siblings].filter((el) => el !== sheet && !keep.has(el.getAttribute('role') ?? ''));
}

/**
 * Make `targets` inert and return a function that undoes exactly that: an
 * element that was already inert before stays inert afterwards.
 */
export function applySheetInert<T extends { inert: boolean }>(targets: T[]): () => void {
	const changed = targets.filter((el) => !el.inert);
	for (const el of changed) el.inert = true;
	return () => {
		for (const el of changed) el.inert = false;
	};
}

/** What can take focus by Tab, before hidden, disabled and inert ones are dropped. */
export const SHEET_TABBABLE_SELECTOR = [
	'a[href]',
	'area[href]',
	'button',
	'input:not([type="hidden"])',
	'select',
	'textarea',
	'iframe',
	'summary',
	'[contenteditable=""]',
	'[contenteditable="true"]',
	'[tabindex]'
].join(',');

/**
 * Tab and Shift+Tab inside the sheet while it is modal. Making the shell inert
 * is not enough: the root layout's "Skip to main content" link and the browser's
 * own controls lie outside it, so Tab past the last control (or Shift+Tab past
 * the first) would leave the dialog. `tabbables` are the controls that stay
 * reachable, in document order: the sheet's own, and those of anything kept
 * live over it (`sheetInertTargets`). Returns the control to focus instead of
 * the browser's next one, or null to let the browser move focus (it stays
 * inside). Focus outside the list goes to the first control, or the last on
 * Shift+Tab. With no controls at all, returns null; the caller keeps focus put.
 */
export function sheetTabTarget<T>(
	tabbables: readonly T[],
	active: T | null,
	shift: boolean
): T | null {
	if (tabbables.length === 0) return null;
	const first = tabbables[0];
	const last = tabbables[tabbables.length - 1];
	const index = active === null ? -1 : tabbables.indexOf(active);
	if (index === -1) return shift ? last : first;
	if (shift && index === 0) return last;
	if (!shift && index === tabbables.length - 1) return first;
	return null;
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

/**
 * Apply a change of window width (`resize`) without losing keyboard focus.
 * Narrowing past the sheet breakpoint closes the sidebar, and a focused
 * control inside it would leave focus on <body>. In that case focus goes to
 * the control the item selected at `location` was opened from (a grid cell,
 * say), else to the header's toggle. The selection itself is kept. `settle`
 * waits for the change to reach the page (Svelte's `tick`).
 */
export async function keepFocusAcrossResize(
	location: string,
	resize: () => void,
	settle: () => Promise<void>,
	doc:
		| Pick<Document, 'activeElement' | 'getElementById' | 'querySelector'>
		| undefined = typeof document === 'undefined' ? undefined : document
): Promise<void> {
	// Read before the change: afterwards the focused control is already gone.
	const wasInside = !!doc?.activeElement?.closest(`#${RIGHT_SIDEBAR_ID}`);
	resize();
	if (!wasInside) return;
	await settle();
	// Still there (a column, or a sheet that stayed up): focus stayed with it.
	if (doc?.getElementById(RIGHT_SIDEBAR_ID)) return;
	const selected = get(selectedStore);
	const opener = selected?.page === location ? selected.opener : null;
	if (opener?.isConnected) opener.focus();
	else focusRightSidebarOpener(doc);
}

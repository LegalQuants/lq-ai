/**
 * The right sidebar, the page header and the chat's details rendered to HTML
 * in node (`svelte/server`), plus ChatPanel's test-id checklist
 * (interface-redesign P1.4; the cutover, P1.3c, made it the only place for
 * the side panels).
 *
 * SSR runs every `$:` statement and no `onMount`, so the narrow-screen
 * detection is not exercised here (see rightSidebar.test.ts for the helpers).
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';

vi.mock('../api/receipts', () => ({
	listChatReceipts: vi.fn(async () => []),
	exportChatReceiptsJsonl: vi.fn(async () => ({ jsonl: '', filename: 'x.jsonl' }))
}));

import RightSidebar from '../components/RightSidebar.svelte';
import PageHeader from '../components/PageHeader.svelte';
import ChatDetailsPanel from '../components/ChatDetailsPanel.svelte';
import ReceiptsDrawer from '../components/ReceiptsDrawer.svelte';
import {
	RIGHT_SIDEBAR_STORAGE_KEY,
	clearRightSidebarItem,
	clearShellContext,
	publishShellContext,
	selectRightSidebarItem,
	setPageHeader,
	rightSidebarNarrow,
	rightSidebarOpen,
	type RightSidebarContent
} from '../rightSidebar';
import type { FileMeta } from '../types';

const owner = Symbol('test');
const here = dirname(fileURLToPath(import.meta.url));

const file = (id: string, name: string): FileMeta =>
	({ id, filename: name, ingestion_status: 'ready' }) as unknown as FileMeta;

function chatDetails(over: Record<string, unknown> = {}): RightSidebarContent {
	return {
		label: 'Chat details',
		component: ChatDetailsPanel,
		props: {
			chatId: 'c1',
			chatFiles: [file('f1', 'msa.txt')],
			projectFiles: [],
			attachLimitReached: true,
			receiptsOpen: true,
			...over
		}
	};
}

/** Storage seen by the components' default accessors during SSR. */
function stubStorage(map: Record<string, boolean> | null): void {
	const store = new Map<string, string>();
	if (map) store.set(RIGHT_SIDEBAR_STORAGE_KEY, JSON.stringify(map));
	vi.stubGlobal('window', {
		localStorage: {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => void store.set(k, v)
		}
	});
}

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	publishShellContext(Symbol('reset'), null, null);
	clearRightSidebarItem(owner);
	rightSidebarOpen.set(true);
	rightSidebarNarrow.set(false);
});

/** The markup without svelte/server's hydration comments. */
function strip(body: string): string {
	return body.replace(/<!--[\s\S]*?-->/g, '');
}

/** The `<aside …>…</aside>` of the sidebar, or null. */
function aside(body: string): string | null {
	const m = body.match(/<aside\b[^>]*id="lq-right-sidebar"[\s\S]*<\/aside>/);
	return m ? m[0] : null;
}

describe('RightSidebar', () => {
	it('renders nothing when the page published nothing (the middle widens)', () => {
		const body = render(RightSidebar, { props: { pathname: '/lq-ai/chats' } }).body;
		expect(body).not.toContain('<aside');
		expect(body).not.toContain('lq-right-sidebar');
	});

	it('is a named modal dialog only as a sheet on a narrow screen', () => {
		publishShellContext(owner, { title: 'Liability cap' }, chatDetails());
		const wide = aside(render(RightSidebar, { props: { pathname: '/lq-ai/chats' } }).body);
		expect(wide).not.toMatch(/^<aside\b[^>]*role="dialog"/);
		expect(wide).not.toContain('aria-modal');

		// A server render cannot show the sheet (the page sync closes it on a
		// narrow screen before anything reveals it), so read the source: the
		// dialog role, aria-modal and the inert action follow sheet mode only.
		const source = readFileSync(resolve(here, '../components/RightSidebar.svelte'), 'utf8');
		expect(source).toContain(`role={mode === 'sheet' ? 'dialog' : undefined}`);
		expect(source).toContain(`aria-modal={mode === 'sheet' ? 'true' : undefined}`);
		expect(source).toContain(`use:sheetModal={mode === 'sheet'}`);
	});

	it('is a labelled complementary landmark with a named close button around the page’s content', () => {
		publishShellContext(owner, { title: 'Liability cap' }, chatDetails());
		const html = aside(render(RightSidebar, { props: { pathname: '/lq-ai/chats' } }).body);
		expect(html).not.toBeNull();
		expect(html).toMatch(/^<aside\b[^>]*aria-label="Chat details"/);
		expect(html).toContain('data-mode="open"');
		expect(html).toMatch(/<h2 class="lq-right-sidebar-title[^"]*">Chat details<\/h2>/);
		expect(html).toMatch(
			/<button[^>]*type="button"[^>]*aria-label="Close chat details"[^>]*data-right-sidebar-close/
		);
		expect(html).toContain('data-testid="lq-chat-details"');
	});

	it('is absent on a page where the person closed it, and open on another page', () => {
		publishShellContext(owner, { title: 'T' }, chatDetails());
		stubStorage({ '/lq-ai/chats': false });
		expect(aside(render(RightSidebar, { props: { pathname: '/lq-ai/chats' } }).body)).toBeNull();
		expect(
			aside(render(RightSidebar, { props: { pathname: '/lq-ai/matters/m1' } }).body)
		).not.toBeNull();
	});

	it('stays open when storage is unreadable', () => {
		publishShellContext(owner, { title: 'T' }, chatDetails());
		vi.stubGlobal('window', {
			get localStorage(): Storage {
				throw new DOMException('blocked', 'SecurityError');
			}
		});
		expect(
			aside(render(RightSidebar, { props: { pathname: '/lq-ai/chats' } }).body)
		).not.toBeNull();
	});
});

describe('PageHeader', () => {
	it('renders nothing without a published title', () => {
		expect(render(PageHeader, { props: { pathname: '/lq-ai' } }).body).not.toContain('<header');
	});

	it('renders the title, and no toggle when there is no sidebar content', () => {
		publishShellContext(owner, { title: 'Liability cap in the Halden MSA' }, null);
		const body = render(PageHeader, { props: { pathname: '/lq-ai/chats' } }).body;
		expect(body).toMatch(/<header class="lq-page-header[^"]*" data-testid="lq-page-header">/);
		expect(body).toMatch(
			/<h1 class="lq-page-header-title[^"]*" title="[^"]*">Liability cap in the Halden MSA<\/h1>/
		);
		expect(body).not.toContain('aria-controls');
	});

	it('carries a toggle that points at the sidebar and says whether it is open', () => {
		publishShellContext(owner, { title: 'T' }, chatDetails());
		let body = render(PageHeader, { props: { pathname: '/p' } }).body;
		let toggle = body.match(/<button[^>]*data-testid="lq-page-header-sidebar-toggle"[^>]*>/)?.[0];
		expect(toggle).toContain('aria-controls="lq-right-sidebar"');
		expect(toggle).toContain('aria-expanded="true"');
		expect(toggle).toContain('aria-label="Hide chat details"');
		rightSidebarOpen.set(false);
		body = render(PageHeader, { props: { pathname: '/p' } }).body;
		toggle = body.match(/<button[^>]*data-testid="lq-page-header-sidebar-toggle"[^>]*>/)?.[0];
		expect(toggle).toContain('aria-expanded="false"');
		expect(toggle).toContain('aria-label="Show chat details"');
	});

	it('renders the breadcrumb as links before the one h1 ("parent / title")', () => {
		setPageHeader(owner, {
			title: 'NDA Review',
			breadcrumb: [
				{ label: 'Customise', href: '/lq-ai/customise' },
				{ label: 'Skills', href: '/lq-ai/skills' }
			]
		});
		const body = strip(render(PageHeader, { props: { pathname: '/lq-ai/skills/s1' } }).body);
		const nav = body.match(/<nav\b[^>]*aria-label="Breadcrumb"[\s\S]*?<\/nav>/)?.[0];
		expect(nav).toBeDefined();
		expect([...nav!.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[1], m[2]])).toEqual([
			['/lq-ai/customise', 'Customise'],
			['/lq-ai/skills', 'Skills']
		]);
		expect(nav).toMatch(/<span class="lq-page-header-sep[^"]*" aria-hidden="true">\/<\/span>/);
		// The crumbs come first, then the title; the page has exactly one h1.
		expect(body.indexOf('aria-label="Breadcrumb"')).toBeLessThan(body.indexOf('<h1'));
		expect(body.match(/<h1\b/g)).toHaveLength(1);
		expect(body).toMatch(/<h1 class="lq-page-header-title[^"]*" title="[^"]*">NDA Review<\/h1>/);
	});

	it('has no breadcrumb navigation when none is published', () => {
		setPageHeader(owner, { title: 'Audit log' });
		const body = render(PageHeader, { props: { pathname: '/lq-ai/admin/audit-log' } }).body;
		expect(body).not.toContain('<nav');
		expect(body).not.toContain('lq-page-header-sep');
		expect(body).toMatch(/<h1 class="lq-page-header-title[^"]*" title="[^"]*">Audit log<\/h1>/);
	});

	it('renders the actions at the right end, before the sidebar toggle', () => {
		publishShellContext(owner, { title: 'T' }, chatDetails());
		setPageHeader(owner, {
			title: 'Tabular',
			actions: [
				{ label: 'Export', onSelect: () => undefined, testId: 'export-action' },
				{ label: 'New tabular review', href: '/lq-ai/tabular/new', variant: 'primary' },
				{ label: 'Archive', onSelect: () => undefined, disabled: true }
			]
		});
		const body = strip(render(PageHeader, { props: { pathname: '/lq-ai/tabular' } }).body);
		const end = body.match(/<div class="lq-page-header-end[\s\S]*<\/div>/)?.[0] ?? '';
		expect(end).toMatch(/<button[^>]*data-testid="export-action"[^>]*>Export<\/button>/);
		expect(end).toMatch(/class="lq-btn lq-btn-outline lq-btn-sm lq-tone-neutral/);
		expect(end).toMatch(
			/<a class="lq-page-header-action[^"]*lq-page-header-action-primary[^"]*" href="\/lq-ai\/tabular\/new"[^>]*>New tabular review<\/a>/
		);
		expect(end).toMatch(/<button[^>]*disabled[^>]*>Archive<\/button>/);
		expect(end.indexOf('Archive')).toBeLessThan(end.indexOf('lq-page-header-sidebar-toggle'));
		// Actions are not sidebar toggles.
		expect(end.match(/aria-controls=/g)).toHaveLength(1);
	});

	it('keeps a long title whole in the markup and cuts it with an ellipsis in CSS', () => {
		const long = 'Liability cap in the Halden master services agreement, '.repeat(6).trim();
		setPageHeader(owner, {
			title: long,
			breadcrumb: [{ label: 'A very long matter name '.repeat(5).trim(), href: '/m' }]
		});
		const body = render(PageHeader, { props: { pathname: '/p' } }).body;
		expect(body).toContain(`>${long}</h1>`);
		// The full title stays readable as the heading's tooltip when it is cut.
		expect(body).toMatch(new RegExp(`<h1 class="lq-page-header-title[^"]*" title="${long}">`));
		const css = readFileSync(resolve(here, '../components/PageHeader.svelte'), 'utf8');
		const rule = (sel: string) => css.match(new RegExp(`\\${sel} \\{([^}]*)\\}`))?.[1] ?? '';
		for (const sel of ['.lq-page-header-title', '.lq-page-header-crumbs a']) {
			expect(rule(sel), sel).toContain('text-overflow: ellipsis');
			expect(rule(sel), sel).toContain('white-space: nowrap');
			expect(rule(sel), sel).toContain('min-width: 0');
		}
		expect(rule('.lq-page-header-lead')).toContain('min-width: 0');
		expect(rule('.lq-page-header-end')).toContain('flex-shrink: 0');
		// The primary link action has a visible hover, from tokens (as LqButton's filled accent).
		expect(rule('.lq-page-header-action-primary:hover')).toContain(
			'color-mix(in srgb, var(--lq-accent) 82%, var(--lq-canvas))'
		);
	});
});

describe('RightSidebar and the selected item', () => {
	it('shows the header toggle only for the selected query without relying on sidebar cleanup', () => {
		const pathname = '/lq-ai/knowledge';
		setPageHeader(owner, { title: 'Knowledge' });
		selectRightSidebarItem(owner, pathname + '?kb=a', chatDetails({}));
		const header = (search: string) => render(PageHeader, { props: { pathname, search } }).body;
		const toggle = 'data-testid="lq-page-header-sidebar-toggle"';
		expect(header('?kb=a')).toContain(toggle);
		expect(header('?kb=b')).not.toContain(toggle);
	});

	it('shows the selected row’s details on its page, with the header toggle for it', () => {
		selectRightSidebarItem(owner, '/lq-ai/admin/audit-log', chatDetails({}));
		const html = aside(render(RightSidebar, { props: { pathname: '/lq-ai/admin/audit-log' } }).body);
		expect(html).not.toBeNull();
		expect(html).toContain('data-testid="lq-chat-details"');
		setPageHeader(owner, { title: 'Audit log' });
		const header = render(PageHeader, { props: { pathname: '/lq-ai/admin/audit-log' } }).body;
		expect(header).toContain('data-testid="lq-page-header-sidebar-toggle"');
	});

	it('is not shown after a route change, even if the page did not clear it', () => {
		selectRightSidebarItem(owner, '/lq-ai/admin/audit-log', chatDetails({}));
		expect(aside(render(RightSidebar, { props: { pathname: '/lq-ai/admin/models' } }).body)).toBeNull();
		setPageHeader(owner, { title: 'Models' });
		const header = render(PageHeader, { props: { pathname: '/lq-ai/admin/models' } }).body;
		expect(header).not.toContain('aria-controls');
	});

	it('is cleared when the page that selected it clears', () => {
		selectRightSidebarItem(owner, '/p', chatDetails({}));
		clearShellContext(owner);
		expect(aside(render(RightSidebar, { props: { pathname: '/p' } }).body)).toBeNull();
	});
});

describe('ChatDetailsPanel inside the sidebar (the moved panels keep every control)', () => {
	const MOVED_TEST_IDS = [
		'lq-ai-attached-files-panel',
		'lq-ai-upload-btn',
		'lq-ai-attach-limit-notice',
		'lq-ai-file-input',
		'lq-ai-detach-f1',
		'export-jsonl',
		'empty-state'
	];

	it('puts the attached files and the receipts, with all their test ids, inside the aside', () => {
		publishShellContext(owner, { title: 'T' }, chatDetails());
		const html = aside(render(RightSidebar, { props: { pathname: '/lq-ai/chats' } }).body)!;
		for (const id of MOVED_TEST_IDS) expect(html, id).toContain(`data-testid="${id}"`);
		// No narrow "Attached files" toggle: it belonged to the matter page's embedded chat (P2.3).
		expect(html).not.toContain('id="matter-files-toggle"');
		expect(html).toContain('aria-label="Close receipts drawer"');
		// The receipts become a section of the sidebar, not a second complementary landmark.
		expect(html.match(/<aside\b/g)).toHaveLength(1);
		expect(html).toMatch(
			/<section[^>]*class="receipts-drawer[^"]*embedded[^"]*"[^>]*aria-label="Receipts drawer"/
		);
	});

	it('shows the receipts only while the receipts toggle has them open', () => {
		publishShellContext(owner, { title: 'T' }, chatDetails({ receiptsOpen: false }));
		const html = aside(render(RightSidebar, { props: { pathname: '/lq-ai/chats' } }).body)!;
		expect(html).toContain('data-testid="lq-ai-attached-files-panel"');
		expect(html).not.toContain('export-jsonl');
	});

	it('keeps ReceiptsDrawer its own landmark when rendered outside the sidebar', () => {
		const body = render(ReceiptsDrawer, { props: { open: true, chatId: 'c1' } }).body;
		expect(body).toMatch(
			/<aside[^>]*class="receipts-drawer[^"]*"[^>]*aria-label="Receipts drawer"/
		);
		expect(body).not.toContain('embedded');
	});
});

describe('ChatPanel test-id checklist', () => {
	const source = readFileSync(resolve(here, '../components/ChatPanel.svelte'), 'utf8');
	const markup = source.slice(source.lastIndexOf('</script>'));

	/** Original ChatPanel IDs plus the skipped-skills warning, less the Enhance button. */
	const CHAT_PANEL_TEST_IDS = [
		'lq-ai-abort-btn',
		'lq-ai-attach-kb-btn',
		'lq-ai-attachment-warning',
		'lq-ai-chat-header',
		'lq-ai-chat-shell',
		'lq-ai-composer',
		'lq-ai-composer-input',
		'lq-ai-harness-block',
		'lq-ai-harness-recheck',
		'lq-ai-harness-strip',
		'lq-ai-receipts-toggle',
		'lq-ai-run-profiles-error',
		'lq-ai-run-propose-hint',
		'lq-ai-send-btn',
		'lq-ai-send-error',
		'lq-ai-skipped-matter-skills',
		'lq-ai-slash-popover-anchor',
		'lq-ai-sticky-toggle'
	];

	// P2.1a: the message box draws the input, Send and Stop for ChatPanel, with their old ids,
	// and ChatPanel adds the + menu's file chooser.
	const boxSource = readFileSync(resolve(here, '../components/MessageBox.svelte'), 'utf8');
	const boxMarkup = boxSource.slice(boxSource.lastIndexOf('</script>'));
	const IN_MESSAGE_BOX = ['lq-ai-abort-btn', 'lq-ai-composer-input', 'lq-ai-send-btn'];

	// Less 'lq-ai-enhance-btn': Enhance moved into the + menu (F7, committee 13 December 2026).
	// P2.1b: the second header ('lq-ai-chat-header') is gone: the title and matter are in the page
	// header, and the empty state and the rename form take its place. "Keep skills on" moved to the
	// sidebar's Skills section (ChatDetailsPanel), with its id.
	const GONE_OR_MOVED = ['lq-ai-chat-header', 'lq-ai-sticky-toggle'];
	const ADDED_BY_P2_1B = [
		'lq-ai-chat-empty',
		'lq-ai-chat-rename',
		'lq-ai-chat-rename-input',
		'lq-ai-chat-rename-save',
		'lq-ai-chat-rename-cancel',
		'lq-ai-chat-status-slot'
	];
	// W046: "Try again" after a failed access check, and a confirmed chat's thread that did not load.
	const ADDED_BY_W046 = [
		'lq-ai-chat-open-retry',
		'lq-ai-chat-thread-error',
		'lq-ai-chat-thread-retry'
	];

	it('carries each expected test ID exactly once, three through the message box', () => {
		const ids = (html: string) => [...html.matchAll(/data-testid="([^"]+)"/g)].map((m) => m[1]);
		const found = ids(markup).sort();
		expect(found).toEqual(
			[
				...CHAT_PANEL_TEST_IDS.filter(
					(id) => !IN_MESSAGE_BOX.includes(id) && !GONE_OR_MOVED.includes(id)
				),
				'lq-ai-composer-file-input',
				'lq-ai-composer-extras',
				...ADDED_BY_P2_1B,
				...ADDED_BY_W046
			].sort()
		);
		const details = readFileSync(resolve(here, '../components/ChatDetailsPanel.svelte'), 'utf8');
		expect(ids(details.slice(details.lastIndexOf('</script>')))).toContain('lq-ai-sticky-toggle');
		const inBox = ids(boxMarkup);
		for (const id of IN_MESSAGE_BOX) expect(inBox.filter((x) => x === id), id).toHaveLength(1);
		expect(markup).toContain('<MessageBox');
	});

	it('renders the side panels only through the right sidebar, always', () => {
		// The cutover removed the switch and the copy of the panels beside the chat.
		expect(markup).not.toContain('<AttachedFilesPanel');
		expect(markup).not.toContain('<ReceiptsDrawer');
		expect(source).not.toContain('sidebarShell');
		expect(source).not.toContain('readShellSwitch');
		// Published on every change, not behind a condition.
		expect(source).toMatch(/\$: publishShellContext\(\n\t\tshellOwner,/);
		expect(source).toContain('component: ChatDetailsPanel');
	});

	it('gives the sidebar the panel props the panels had beside the chat', () => {
		for (const prop of [
			'chatFiles',
			'projectFiles',
			'uploading',
			'attachLimitReached',
			'onUpload: uploadAttached',
			'onDetach: detachFile',
			'newHarness: harnessChosen',
			'receiptsOpen: receiptsDrawerOpen'
		])
			expect(source, prop).toContain(prop);
		expect(source).not.toContain('projectIdFilter');
	});
});

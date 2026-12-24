/**
 * The page-header and right-sidebar contract any page can publish to
 * (interface-redesign Stage 2, S2-1): the header with a breadcrumb and
 * actions, the owner rule, the selected item that belongs to one page, and
 * the helper that clears what a page published when it is destroyed.
 */
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';
import { get } from 'svelte/store';
import { render } from 'svelte/server';

import PageShellFixture from './fixtures/PageShellFixture.svelte';
import PageShellStackFixture from './fixtures/PageShellStackFixture.svelte';
import RightSidebar from '../components/RightSidebar.svelte';
import {
	RIGHT_SIDEBAR_STORAGE_KEY,
	clearRightSidebarItem,
	clearShellContext,
	closeRightSidebar,
	createPageShell,
	dropStaleRightSidebarItem,
	rightSidebarLocation,
	pageHeaderContent,
	publishShellContext,
	rightSidebarContent,
	rightSidebarOpen,
	rightSidebarSelected,
	selectRightSidebarItem,
	setPageHeader,
	showRightSidebarOverlay,
	clearRightSidebarOverlay,
	shownRightSidebarContent,
	syncRightSidebarForPage,
	type PageHeaderAction,
	type RightSidebarContent
} from '../rightSidebar';

const details = (label = 'Audit entry'): RightSidebarContent => ({
	label,
	component: null,
	props: {}
});

afterEach(() => {
	publishShellContext(Symbol('reset'), null, null);
	clearRightSidebarOverlay();
	// No selection belongs to this location, so any one left is dropped.
	dropStaleRightSidebarItem('\0');
	rightSidebarOpen.set(true);
});

class MemoryStorage {
	map = new Map<string, string>();
	getItem(k: string): string | null {
		return this.map.get(k) ?? null;
	}
	setItem(k: string, v: string): void {
		this.map.set(k, v);
	}
}

/** The header's title in rendered markup. */
const shownTitle = (body: string) => body.match(/<h1\b[^>]*>([^<]*)<\/h1>/)?.[1] ?? null;

describe('header publishers form a stack keyed by owner', () => {
	it('shows the newest; when the child clears, the layout’s title is back', () => {
		const layout = createPageShell({ title: 'Account settings' });
		const child = createPageShell({ title: 'Appearance' });
		expect(get(pageHeaderContent)?.title).toBe('Appearance');
		child.clear();
		expect(get(pageHeaderContent)?.title).toBe('Account settings');
		layout.clear();
		expect(get(pageHeaderContent)).toBeNull();
	});

	it('removes an owner from anywhere in the stack, and updates keep their place', () => {
		const a = createPageShell({ title: 'A' });
		const b = createPageShell({ title: 'B' });
		const c = createPageShell({ title: 'C' });
		b.clear();
		expect(get(pageHeaderContent)?.title).toBe('C');
		a.header({ title: 'A2' });
		// Updating an older publisher does not bring it to the top.
		expect(get(pageHeaderContent)?.title).toBe('C');
		c.header(null);
		expect(get(pageHeaderContent)?.title).toBe('A2');
		a.clear();
	});

	it('chat’s publishShellContext is the one unguarded writer: null empties the stack', () => {
		createPageShell({ title: 'Layout' });
		const chat = Symbol('chat');
		publishShellContext(chat, { title: 'A chat' }, null);
		expect(get(pageHeaderContent)?.title).toBe('A chat');
		publishShellContext(chat, null, null);
		expect(get(pageHeaderContent)).toBeNull();
	});

	it('in components: a layout and its page, and two components on one page', () => {
		let body = render(PageShellStackFixture, {
			props: { layoutTitle: 'Account settings', children: ['Appearance'] }
		}).body;
		expect(shownTitle(body)).toBe('Appearance');
		body = render(PageShellStackFixture, {
			props: { layoutTitle: 'Account settings', children: [] }
		}).body;
		expect(shownTitle(body)).toBe('Account settings');
		body = render(PageShellStackFixture, { props: { children: ['First', 'Second'] } }).body;
		expect(shownTitle(body)).toBe('Second');
		// Every publisher cleared its own entry when the render was torn down.
		expect(get(pageHeaderContent)).toBeNull();
	});
});

describe('the selected item belongs to a path and its query', () => {
	const list = '/lq-ai/knowledge';

	it('shows at its own query only', () => {
		selectRightSidebarItem(Symbol('list'), rightSidebarLocation(list, '?kb=a'), details());
		const selected = get(rightSidebarSelected);
		expect(shownRightSidebarContent(rightSidebarLocation(list, '?kb=a'), null, null, selected)).not.toBeNull();
		expect(shownRightSidebarContent(rightSidebarLocation(list, '?kb=b'), null, null, selected)).toBeNull();
		expect(shownRightSidebarContent(list, null, null, selected)).toBeNull();
	});

	it('is dropped on moving to another query, so coming back does not bring it back', () => {
		selectRightSidebarItem(Symbol('list'), rightSidebarLocation(list, '?kb=a'), details());
		const at = (search: string) =>
			render(RightSidebar, { props: { pathname: list, search } }).body.includes('<aside');
		expect(at('?kb=a')).toBe(true);
		expect(at('?kb=b')).toBe(false);
		expect(get(rightSidebarSelected)).toBeNull();
		expect(at('?kb=a')).toBe(false);
	});
});

describe('the selection and the sidebar’s open state', () => {
	it('a deliberate selection replaces Notifications, but a poll leaves it on top', () => {
		const shell = createPageShell();
		const opener = {} as HTMLElement;
		showRightSidebarOverlay(details('Notifications'));
		shell.select('/p', details('Row'), opener);
		expect(get(rightSidebarContent)).toBeNull();
		expect(get(rightSidebarSelected)?.value.label).toBe('Row');

		showRightSidebarOverlay(details('Notifications'));
		shell.refreshSelection('/p', details('Updated'));
		expect(get(rightSidebarContent)?.label).toBe('Notifications');
		expect(closeRightSidebar('/p', false).overlay).toBe(true);
		expect(get(rightSidebarSelected)?.value.label).toBe('Updated');
		expect(closeRightSidebar('/p', false).opener).toBe(opener);
	});

	it('refresh cannot reopen a sheet after resize or revive a dismissed selection', () => {
		const shell = createPageShell();
		shell.select('/p', details());
		syncRightSidebarForPage('/p', true, () => new MemoryStorage());
		shell.refreshSelection('/p', details('Fresh'));
		expect(get(rightSidebarSelected)?.value.label).toBe('Fresh');
		expect(get(rightSidebarOpen)).toBe(false);
		shell.clearSelection();
		shell.refreshSelection('/p', details('Late'));
		expect(get(rightSidebarSelected)).toBeNull();
	});

	it('ignores refreshes from other owners and queries', () => {
		const shell = createPageShell();
		shell.select('/p?q=a', details('Current'));
		createPageShell().refreshSelection('/p?q=a', details('Other owner'));
		shell.refreshSelection('/p?q=b', details('Other query'));
		expect(get(rightSidebarSelected)?.value.label).toBe('Current');
	});

	it.each([true, false])('restores standing content to open=%s without persisting', (open) => {
		const storage = new MemoryStorage();
		publishShellContext(Symbol('page'), null, details('Standing'));
		rightSidebarOpen.set(open);
		const shell = createPageShell();
		shell.select('/p', details('First'));
		shell.select('/p', details('Second'));
		closeRightSidebar('/p', false, () => storage);
		expect(get(rightSidebarSelected)).toBeNull();
		expect(get(rightSidebarContent)?.label).toBe('Standing');
		expect(get(rightSidebarOpen)).toBe(open);
		expect(storage.map.size).toBe(0);
	});

	it('closing while a selection shows clears it and records no preference', () => {
		const storage = new MemoryStorage();
		const location = rightSidebarLocation('/lq-ai/admin/audit-log', '?entry=1');
		selectRightSidebarItem(Symbol('list'), location, details());
		const closed = closeRightSidebar('/lq-ai/admin/audit-log', false, () => storage, location);
		expect(closed.overlay).toBe(false);
		expect(get(rightSidebarSelected)).toBeNull();
		expect(get(rightSidebarOpen)).toBe(false);
		expect(storage.map.has(RIGHT_SIDEBAR_STORAGE_KEY)).toBe(false);
	});

	it('closing with no selection still remembers it for the page', () => {
		const storage = new MemoryStorage();
		closeRightSidebar('/p', false, () => storage, '/p');
		expect(JSON.parse(storage.map.get(RIGHT_SIDEBAR_STORAGE_KEY)!)).toEqual({ '/p': false });
	});

	it('after clearSelection the sidebar is back in its state from before the selection', () => {
		const shell = createPageShell();
		rightSidebarOpen.set(false);
		shell.select('/p', details('Row 1'));
		expect(get(rightSidebarOpen)).toBe(true);
		// A second selection keeps the state from before the first.
		shell.select('/p', details('Row 2'));
		shell.clearSelection();
		expect(get(rightSidebarOpen)).toBe(false);

		rightSidebarOpen.set(true);
		shell.select('/p', details());
		shell.clearSelection();
		expect(get(rightSidebarOpen)).toBe(true);
	});
});

describe('the page header', () => {
	it('carries a breadcrumb and actions with the title', () => {
		const owner = Symbol('page');
		setPageHeader(owner, {
			title: 'Commercial precedents',
			breadcrumb: [{ label: 'Knowledge bases', href: '/lq-ai/knowledge' }],
			actions: [{ label: 'Archive', onSelect: () => undefined }]
		});
		expect(get(pageHeaderContent)).toEqual({
			title: 'Commercial precedents',
			breadcrumb: [{ label: 'Knowledge bases', href: '/lq-ai/knowledge' }],
			actions: [{ label: 'Archive', onSelect: expect.any(Function) }]
		});
	});

	it('leaves the page sidebar content alone when only the header is set', () => {
		const chat = Symbol('chat');
		publishShellContext(chat, { title: 'Chat' }, details('Chat details'));
		setPageHeader(Symbol('page'), { title: 'Other' });
		expect(get(pageHeaderContent)?.title).toBe('Other');
		expect(get(rightSidebarContent)?.label).toBe('Chat details');
	});

	it('clears the header with null only for its own owner', () => {
		const next = Symbol('next');
		const old = Symbol('old');
		setPageHeader(old, { title: 'Old page' });
		setPageHeader(next, { title: 'Next page' });
		setPageHeader(old, null);
		clearShellContext(old);
		expect(get(pageHeaderContent)?.title).toBe('Next page');
		setPageHeader(next, null);
		expect(get(pageHeaderContent)).toBeNull();
	});
});

describe('header actions', () => {
	it('allows a missing action target only for a disabled placeholder', () => {
		expectTypeOf<{ label: string; disabled: true }>().toMatchTypeOf<PageHeaderAction>();
		expectTypeOf<{ label: string }>().not.toMatchTypeOf<PageHeaderAction>();
		expectTypeOf<{ label: string; disabled: false }>().not.toMatchTypeOf<PageHeaderAction>();
	});
});

describe('the selected item', () => {
	it('opens the sidebar and shows only on the page it was selected on', () => {
		rightSidebarOpen.set(false);
		selectRightSidebarItem(Symbol('list'), '/lq-ai/admin/audit-log', details());
		expect(get(rightSidebarOpen)).toBe(true);
		const selected = get(rightSidebarSelected);
		expect(shownRightSidebarContent('/lq-ai/admin/audit-log', null, null, selected)?.label).toBe(
			'Audit entry'
		);
		expect(shownRightSidebarContent('/lq-ai/admin/models', null, null, selected)).toBeNull();
	});

	it('shows over the page content, and a shell overlay shows over both', () => {
		const page = details('Page');
		const selected = { page: '/p', value: details('Row') };
		expect(shownRightSidebarContent('/p', page, null, selected)?.label).toBe('Row');
		expect(shownRightSidebarContent('/q', page, null, selected)?.label).toBe('Page');
		showRightSidebarOverlay(details('Notifications'));
		expect(
			shownRightSidebarContent('/p', get(rightSidebarContent), 'Notifications', selected)?.label
		).toBe('Notifications');
	});

	it('is cleared only by its owner', () => {
		const list = Symbol('list');
		selectRightSidebarItem(list, '/p', details());
		clearRightSidebarItem(Symbol('other'));
		expect(get(rightSidebarSelected)).not.toBeNull();
		clearShellContext(list);
		expect(get(rightSidebarSelected)).toBeNull();
	});
});

describe('createPageShell', () => {
	it('publishes at once, and its clear removes the header and the selection', () => {
		const shell = createPageShell({ title: 'Audit log' });
		expect(get(pageHeaderContent)?.title).toBe('Audit log');
		shell.header({ title: 'Audit log', actions: [{ label: 'Export', href: '/x' }] });
		expect(get(pageHeaderContent)?.actions).toHaveLength(1);
		shell.select('/lq-ai/admin/audit-log', details());
		expect(get(rightSidebarSelected)?.value.label).toBe('Audit entry');
		shell.clearSelection();
		expect(get(rightSidebarSelected)).toBeNull();
		shell.select('/lq-ai/admin/audit-log', details());
		shell.clear();
		expect(get(pageHeaderContent)).toBeNull();
		expect(get(rightSidebarSelected)).toBeNull();
	});

	it('does not clear what the next page published', () => {
		const old = createPageShell({ title: 'Old' });
		const next = createPageShell({ title: 'Next' });
		old.clear();
		expect(get(pageHeaderContent)?.title).toBe('Next');
		next.clear();
	});
});

describe('usePageShell in a component', () => {
	it('publishes during the first render and clears when the component is destroyed', () => {
		const body = render(PageShellFixture, {
			props: { title: 'Knowledge bases', pathname: '/lq-ai/knowledge' }
		}).body;
		// Published while the component initialised, so the header is in the first frame.
		expect(body).toMatch(/<h1 class="lq-page-header-title[^"]*" title="[^"]*">Knowledge bases<\/h1>/);
		// svelte/server runs onDestroy at the end of the render.
		expect(get(pageHeaderContent)).toBeNull();
	});
});

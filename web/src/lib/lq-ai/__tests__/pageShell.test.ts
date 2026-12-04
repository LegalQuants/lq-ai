/**
 * The page-header and right-sidebar contract any page can publish to
 * (interface-redesign Stage 2, S2-1): the header with a breadcrumb and
 * actions, the owner rule, the selected item that belongs to one page, and
 * the helper that clears what a page published when it is destroyed.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { render } from 'svelte/server';

import PageShellFixture from './fixtures/PageShellFixture.svelte';
import {
	clearRightSidebarItem,
	clearShellContext,
	createPageShell,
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
	// Selected items are owner-guarded: a fresh owner selecting then clearing empties the store.
	const reset = Symbol('reset');
	selectRightSidebarItem(reset, '/', details());
	clearRightSidebarItem(reset);
	rightSidebarOpen.set(true);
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
		expect(body).toMatch(/<h1 class="lq-page-header-title[^"]*">Knowledge bases<\/h1>/);
		// svelte/server runs onDestroy at the end of the render.
		expect(get(pageHeaderContent)).toBeNull();
	});
});

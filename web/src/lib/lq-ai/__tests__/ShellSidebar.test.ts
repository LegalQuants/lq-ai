import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import ShellSidebar from '../components/ShellSidebar.svelte';
import { defaultPreferences, preferences } from '../stores/preferences';
import type { User } from '../nav';

const member: User = {
	id: 'm',
	email: 'm@x',
	is_admin: false,
	must_change_password: false,
	role: 'member'
};
const viewer: User = { ...member, id: 'v', role: 'viewer' };
const adminByRole: User = { ...member, id: 'a1', role: 'admin' };
const adminByFlag: User = { id: 'a2', email: 'a@x', is_admin: true, must_change_password: false };

function html(user: User | null, pathname = '/lq-ai', autonomousEnabled = false): string {
	preferences.set({ ...defaultPreferences, autonomous_enabled: autonomousEnabled });
	return render(ShellSidebar, { props: { user, pathname } }).body;
}

/** Row ids in document order, from the data-nav-id each row carries. */
function rowIds(body: string): string[] {
	return [...body.matchAll(/data-nav-id="([^"]+)"/g)].map((m) => m[1]);
}

/** The opening tag of the row with this id. */
function rowTag(body: string, id: string): string {
	const tag = body.match(new RegExp(`<(?:a|button)\\b[^>]*data-nav-id="${id}"[^>]*>`));
	expect(tag, `row ${id}`).not.toBeNull();
	return tag![0];
}

afterEach(() => preferences.set({ ...defaultPreferences }));

describe('ShellSidebar rows and order (from nav.ts)', () => {
	it('renders the full sidebar in order for an admin with Autonomous on', () => {
		expect(rowIds(html(adminByRole, '/lq-ai', true))).toEqual([
			'new',
			'home',
			'tabular',
			'labs',
			'customise',
			'all-matters',
			'all-chats',
			'learn',
			'trust',
			'admin',
			'account'
		]);
	});

	it('shows Admin for either admin signal and hides it from members and viewers', () => {
		expect(rowIds(html(adminByRole))).toContain('admin');
		expect(rowIds(html(adminByFlag))).toContain('admin');
		expect(rowIds(html(member))).not.toContain('admin');
		expect(rowIds(html(viewer))).not.toContain('admin');
		expect(rowIds(html(null))).not.toContain('admin');
	});

	it('shows Labs only when the Autonomous opt-in is on', () => {
		expect(rowIds(html(member, '/lq-ai', false))).not.toContain('labs');
		expect(rowIds(html(member, '/lq-ai', true))).toContain('labs');
		expect(rowIds(html(adminByRole, '/lq-ai', false))).not.toContain('labs');
	});

	it('links each row to the route nav.ts gives it, Labs and Admin included', () => {
		const body = html(adminByFlag, '/lq-ai', true);
		const hrefs: Record<string, string> = {
			home: '/lq-ai',
			tabular: '/lq-ai/tabular',
			labs: '/lq-ai/autonomous',
			customise: '/lq-ai/skills',
			'all-matters': '/lq-ai/matters',
			'all-chats': '/lq-ai/chats?view=all',
			learn: '/lq-ai/learn',
			trust: '/lq-ai/trust',
			admin: '/lq-ai/admin',
			account: '/lq-ai/settings/account'
		};
		for (const [id, href] of Object.entries(hrefs))
			expect(rowTag(body, id)).toContain(`href="${href}"`);
		expect(rowTag(body, 'new')).toMatch(/^<button/);
		// Customise is one plain row opening the Customise page (C21), not a group.
		expect(rowTag(body, 'customise')).toMatch(/^<a/);
		expect(rowTag(body, 'customise')).not.toContain('aria-expanded');
	});

	it('keeps the full attribution wording at the foot, outside the navigation landmark', () => {
		const body = html(member);
		expect(body).toContain('data-testid="lq-ai-dual-branding-footer"');
		expect(body).toContain('Open-Source Legal AI');
		expect(body).toContain('Web shell powered by');
		expect(body).toContain('(forked at v0.11.0; see ADR 0001)');
		expect(body.indexOf('</nav>')).toBeLessThan(body.indexOf('lq-ai-dual-branding-footer'));
	});
});

describe("ShellSidebar on Admin pages (C54, P2.10)", () => {
	/** Admin navigation entries in document order. */
	function adminIds(body: string): string[] {
		return [...body.matchAll(/data-admin-nav-id="([^"]+)"/g)].map((m) => m[1]);
	}

	const adminRoleAndFlag: User = { ...adminByRole, id: 'a3', is_admin: true };

	it.each([
		['role and flag', adminRoleAndFlag],
		['the flag alone', adminByFlag]
	])("shows an admin (%s) Admin's own navigation in place of the main rows", (_n, user) => {
		const body = html(user, '/lq-ai/admin/audit-log');
		expect(rowIds(body)).toEqual([]);
		expect(adminIds(body)).toEqual([
			'overview',
			'matters',
			'audit-log',
			'models',
			'provider-keys',
			'research-sources',
			'word-addin',
			'intake-bridges',
			'community-skills',
			'developer'
		]);
		expect(body).toContain('href="/lq-ai"');
		expect(body).toContain('Back to LQ.AI');
		expect(body.match(/<nav\b/g)).toHaveLength(1);
		expect(body).toMatch(/<nav[^>]*aria-labelledby="lq-admin-nav-label"/);
		// The attribution stays at the foot, outside the navigation.
		expect(body.indexOf('</nav>')).toBeLessThan(body.indexOf('lq-ai-dual-branding-footer'));
	});

	it.each([
		['/lq-ai/admin', 'overview'],
		['/lq-ai/admin/audit-log', 'audit-log'],
		['/lq-ai/admin/models', 'models'],
		['/lq-ai/admin/developer', 'developer']
	])('marks exactly one Admin entry current on %s', (pathname, id) => {
		const body = html(adminByFlag, pathname);
		expect(body.match(/aria-current="page"/g)).toHaveLength(1);
		expect(body).toMatch(new RegExp(`aria-current="page"[^>]*data-admin-nav-id="${id}"`));
	});

	it.each([
		['member', member],
		['viewer', viewer],
		['signed out', null]
	])('keeps the main rows for a %s on an Admin address, exactly as before', (_n, user) => {
		const onAdmin = html(user, '/lq-ai/admin/provider-keys');
		expect(onAdmin).not.toContain('data-admin-nav-id');
		expect(onAdmin).not.toContain('Back to LQ.AI');
		expect(rowIds(onAdmin)).not.toContain('admin');
		// The same rows as on Home; no row current, as before (Home is the fallback).
		expect(rowIds(onAdmin)).toEqual(rowIds(html(user, '/lq-ai')));
	});

	it('keeps the main rows, Admin row included, for the admin role without the is_admin flag', () => {
		// The pages and the api turn such a person away, so no Admin navigation;
		// the main sidebar's Admin row keeps main's rule (a fork for the maintainer).
		const body = html(adminByRole, '/lq-ai/admin/audit-log');
		expect(body).not.toContain('data-admin-nav-id');
		expect(rowIds(body)).toContain('admin');
		expect(rowIds(body)).toEqual(rowIds(html(adminByRole, '/lq-ai')));
	});

	it('keeps the main rows for an admin everywhere else', () => {
		const body = html(adminByRole, '/lq-ai/administer');
		expect(body).not.toContain('data-admin-nav-id');
		expect(rowIds(body)).toContain('admin');
	});
});

describe('ShellSidebar landmarks, current row and the Customise group', () => {
	it('is one labelled navigation landmark', () => {
		const body = html(member);
		expect(body.match(/<nav\b/g)).toHaveLength(1);
		expect(body).toMatch(/<nav[^>]*aria-label="Primary"/);
		expect(body).not.toContain('role="tab');
	});

	it.each([
		['/lq-ai', 'home'],
		['/lq-ai/tabular/abc', 'tabular'],
		['/lq-ai/matters/123', 'all-matters'],
		['/lq-ai/chats/abc', 'all-chats'],
		['/lq-ai/settings/appearance', 'account'],
		['/lq-ai/autonomous/sessions/1', 'labs'],
		['/lq-ai/trust', 'trust']
	])('marks exactly one row current on %s', (pathname, id) => {
		const body = html(adminByRole, pathname, true);
		expect(body.match(/aria-current="page"/g)).toHaveLength(1);
		expect(rowTag(body, id)).toContain('aria-current="page"');
	});

	it('never marks New current (a new chat belongs to All chats)', () => {
		const body = html(member, '/lq-ai/chats');
		expect(rowTag(body, 'new')).not.toContain('aria-current');
		expect(rowTag(body, 'all-chats')).toContain('aria-current="page"');
	});

	it('has no Customise group and no rows for its areas', () => {
		const body = html(member, '/lq-ai');
		expect(body).not.toContain('lq-sidebar-group-customise');
		for (const id of ['skills', 'knowledge', 'playbooks', 'saved-prompts'])
			expect(body).not.toContain(`data-nav-id="${id}"`);
		expect(rowTag(body, 'customise')).not.toContain('aria-current');
	});

	it.each([
		'/lq-ai/skills',
		'/lq-ai/skills/new',
		'/lq-ai/skills/s1',
		'/lq-ai/skills/s1/edit',
		'/lq-ai/skills/workspaces',
		'/lq-ai/knowledge',
		'/lq-ai/knowledge/kb-1',
		'/lq-ai/playbooks',
		'/lq-ai/playbooks/easy',
		'/lq-ai/playbook-executions/e1',
		'/lq-ai/saved-prompts'
	])('marks Customise, and only Customise, current on %s', (pathname) => {
		const body = html(member, pathname);
		expect(rowTag(body, 'customise')).toContain('aria-current="page"');
		expect(rowTag(body, 'customise')).toContain('lq-sidebar-row-current');
		expect(body.match(/aria-current="page"/g)).toHaveLength(1);
	});
});

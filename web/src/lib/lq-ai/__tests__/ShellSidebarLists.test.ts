/**
 * The left sidebar's P1.3b parts rendered to HTML in node (`svelte/server`):
 * recent matters and chats, the notification bell in its two places, and the
 * collapsed strip. SSR runs every `$:` statement and no `onMount`.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ShellSidebar from '../components/ShellSidebar.svelte';
import NotificationsPanel from '../components/NotificationsPanel.svelte';
import RightSidebar from '../components/RightSidebar.svelte';
import { createSidebarLists } from '../sidebarLists';
import { createNotificationBell } from '../autonomous/notification-bell-controller';
import { leftSidebarNarrow, leftSidebarOpen } from '../leftSidebar';
import { clearRightSidebarOverlay, showRightSidebarOverlay } from '../rightSidebar';
import { activeChatStore, chatsStore } from '../stores';
import type { Chat, Project } from '../types';
import type { User } from '../nav';

const member: User = {
	id: 'u1',
	email: 'm@x',
	is_admin: false,
	must_change_password: false,
	role: 'member'
};

const project = (id: string, name: string, updated: string): Project => ({
	id,
	name,
	slug: id,
	owner_id: 'u1',
	privileged: false,
	created_at: '2026-11-01T00:00:00Z',
	updated_at: updated
});
const chat = (
	id: string,
	title: string,
	projectId: string | null,
	updated: string,
	owner = 'u1'
): Chat => ({
	id,
	title,
	owner_id: owner,
	project_id: projectId,
	created_at: '2026-11-01T00:00:00Z',
	updated_at: updated
});

const noFetch = {
	listProjects: async () => {
		throw new Error('SSR tests must not fetch');
	},
	listChats: async () => {
		throw new Error('SSR tests must not fetch');
	}
};

function seeded() {
	const lists = createSidebarLists(noFetch);
	lists.seed({
		projects: [
			project('m1', 'Kestrel MSA renewal', '2026-11-05T00:00:00Z'),
			project('m2', 'Larkspur', '2026-11-02T00:00:00Z')
		],
		chats: [
			chat('c1', 'Liability cap', 'm1', '2026-11-06T00:00:00Z'),
			chat('c2', 'Redline notes', 'm1', '2026-11-04T00:00:00Z'),
			chat('o1', 'DPA summary', null, '2026-11-03T00:00:00Z')
		],
		loadedAt: 1
	});
	return lists;
}

async function bellWith(count: number) {
	const bell = createNotificationBell({
		listNotifications: async () => ({
			notifications: [
				{
					id: 'n1',
					user_id: 'u1',
					session_id: 's',
					channel: 'in_app',
					title: 'MSA review finished',
					body: 'Three findings.',
					payload: null,
					read_at: null,
					created_at: '2026-11-08T09:05:00Z',
					updated_at: '2026-11-08T09:05:00Z'
				}
			],
			total_count: count,
			limit: 10,
			offset: 0
		}),
		readNotification: async () => {
			throw new Error('not in SSR');
		}
	} as unknown as Parameters<typeof createNotificationBell>[0]);
	await bell.refresh();
	return bell;
}

function html(props: Record<string, unknown> = {}): string {
	return render(ShellSidebar, {
		props: { user: member, pathname: '/lq-ai', lists: seeded(), ...props }
	}).body;
}

const tag = (body: string, attr: string) => {
	const m = body.match(new RegExp(`<(?:a|button|li|div)\\b[^>]*${attr}[^>]*>`));
	expect(m, attr).not.toBeNull();
	return m![0];
};

afterEach(() => {
	leftSidebarOpen.set(true);
	leftSidebarNarrow.set(false);
	chatsStore.set([]);
	activeChatStore.set(null);
	clearRightSidebarOverlay();
});

describe('recent matters and chats', () => {
	it('lists matters with their chats, then other chats, each under its "All" link', () => {
		const body = html();
		const order = [...body.matchAll(/data-(sidebar-matter|sidebar-chat|nav-id)="([^"]+)"/g)]
			.map((m) => m[2])
			.filter(
				(id) =>
					![
						'new',
						'home',
						'tabular',
						'customise',
						'learn',
						'trust',
						'account'
					].includes(id)
			);
		// The "All" links sit on the section's label row, before its list (C10).
		expect(order).toEqual(['all-matters', 'm1', 'c1', 'c2', 'm2', 'all-chats', 'o1']);
		expect(tag(body, 'data-sidebar-matter="m1"')).toContain('href="/lq-ai/matters/m1"');
		expect(tag(body, 'data-sidebar-chat="c1"')).toContain('href="/lq-ai/chats?id=c1"');
		expect(body).toContain('Kestrel MSA renewal');
		expect(body).toContain('DPA summary');
		expect(body).not.toContain('Loading matters');
	});

	it('marks the matter on its page, its open chat within it, and not "All matters"', () => {
		activeChatStore.set(chat('c2', 'Redline notes', 'm1', '2026-11-04T00:00:00Z'));
		const body = html({ pathname: '/lq-ai/matters/m1' });
		expect(tag(body, 'data-sidebar-matter="m1"')).toContain('aria-current="page"');
		expect(tag(body, 'data-sidebar-chat="c2"')).toContain('aria-current="true"');
		expect(tag(body, 'data-nav-id="all-matters"')).not.toContain('aria-current');
		expect(body.match(/aria-current="page"/g)).toHaveLength(1);
	});

	it('marks the open chat on the chats page instead of "All chats"', () => {
		const body = html({ pathname: '/lq-ai/chats', urlChatId: 'o1' });
		expect(tag(body, 'data-sidebar-chat="o1"')).toContain('aria-current="page"');
		expect(tag(body, 'data-nav-id="all-chats"')).not.toContain('aria-current');
		expect(body.match(/aria-current="page"/g)).toHaveLength(1);
	});

	it('keeps "All chats" current for a chat the list does not show', () => {
		const body = html({ pathname: '/lq-ai/chats', urlChatId: 'elsewhere' });
		expect(tag(body, 'data-nav-id="all-chats"')).toContain('aria-current="page"');
	});

	it('shows a new or renamed chat from the open chat page, but never another person’s', () => {
		chatsStore.set([
			chat('o1', 'Renamed DPA', null, '2026-11-03T00:00:00Z'),
			chat('mine', 'Brand new', null, '2026-11-09T00:00:00Z'),
			chat('theirs', 'Someone else', null, '2026-11-09T00:00:00Z', 'u2')
		]);
		const body = html();
		expect(body).toContain('Renamed DPA');
		expect(body).not.toContain('DPA summary');
		expect(body).toContain('data-sidebar-chat="mine"');
		expect(body).not.toContain('data-sidebar-chat="theirs"');
	});

	it('never shows lists loaded for another person', () => {
		const lists = seeded();
		lists.seed({
			user: 'someone-else',
			projects: [project('m9', 'Their matter', '2026-11-05T00:00:00Z')],
			chats: [chat('t1', 'Their chat', null, '2026-11-05T00:00:00Z', 'someone-else')]
		});
		const body = html({ lists });
		expect(body).not.toContain('Their matter');
		expect(body).not.toContain('Their chat');
		lists.seed({ user: 'u1', projects: [project('m1', 'My matter', '2026-11-05T00:00:00Z')] });
		expect(html({ lists })).toContain('My matter');
	});

	it('shows loading before the first load and an error with Retry when it fails, keeping the rows', () => {
		const loading = render(ShellSidebar, {
			props: { user: member, pathname: '/lq-ai', lists: createSidebarLists(noFetch) }
		}).body;
		expect(loading).toContain('Loading matters…');
		expect(loading).toContain('Loading chats…');
		expect(loading).toContain('data-nav-id="all-matters"');

		const failed = seeded();
		failed.seed({
			status: 'error',
			projects: [project('m1', 'Kept matter', '2026-11-05T00:00:00Z')]
		});
		const body = html({ lists: failed });
		expect(body).toContain('data-testid="lq-shell-lists-error"');
		expect(body).toContain('>Retry</button>');
		expect(body).toContain('Kept matter');
		expect(body).toContain('data-nav-id="all-chats"');
	});
});

describe('the notification bell in its two places', () => {
	it('is absent when Automations is off', async () => {
		const body = html({ automations: false, notifications: await bellWith(3) });
		expect(body).not.toContain('lq-shell-bell');
		expect(body).not.toContain('lq-shell-notifications-row');
		expect(body).not.toContain('lq-ai-notification-bell');
	});

	it('shows the icon beside the sidebar toggle and a row under Customise, with the unread count', async () => {
		const body = html({ automations: true, notifications: await bellWith(2) });
		const icon = tag(body, 'data-testid="lq-shell-bell"');
		const row = tag(body, 'data-testid="lq-shell-notifications-row"');
		for (const t of [icon, row]) {
			expect(t).toContain('aria-label="Notifications, 2 unread"');
			expect(t).toContain('aria-expanded="false"');
		}
		// The icon sits in the head, before the toggle; the row right after Customise.
		expect(body.indexOf('lq-shell-bell"')).toBeLessThan(body.indexOf('lq-shell-sidebar-toggle'));
		expect(body.indexOf('lq-shell-sidebar-toggle')).toBeLessThan(body.indexOf('<nav'));
		expect(body.indexOf('data-nav-id="customise"')).toBeLessThan(
			body.indexOf('lq-shell-notifications-row')
		);
		expect(body.indexOf('lq-shell-notifications-row')).toBeLessThan(
			body.indexOf('data-section="matters"')
		);
		expect(body.match(/class="lq-sidebar-count[^"]*"[^>]*>\s*2\s*</g)).toHaveLength(2);
		// The old bell's ids stay with the old bell.
		expect(body).not.toContain('lq-ai-notification-bell');
	});

	it('caps the count at 99+ and has no count at zero', async () => {
		const many = html({ automations: true, notifications: await bellWith(102) });
		expect(tag(many, 'data-testid="lq-shell-bell"')).toContain(
			'aria-label="Notifications, 99+ (102 unread)"'
		);
		expect(many).toContain('99+');
		const none = html({ automations: true, notifications: await bellWith(0) });
		expect(tag(none, 'data-testid="lq-shell-bell"')).toContain('aria-label="Notifications"');
		expect(none).not.toContain('lq-sidebar-count');
	});

	it('reports both controls expanded while the list is shown in the right sidebar', async () => {
		showRightSidebarOverlay({ label: 'Notifications', component: null, props: {} });
		const body = html({ automations: true, notifications: await bellWith(1) });
		expect(tag(body, 'data-testid="lq-shell-bell"')).toContain('aria-expanded="true"');
		expect(tag(body, 'data-testid="lq-shell-notifications-row"')).toContain('aria-expanded="true"');
	});
});

describe('collapse', () => {
	it('is open on a wide screen with a named toggle in the head', () => {
		const body = html();
		expect(tag(body, 'data-testid="lq-shell-sidebar"')).toContain('data-mode="open"');
		const toggle = tag(body, 'data-testid="lq-shell-sidebar-toggle"');
		expect(toggle).toContain('aria-label="Collapse sidebar"');
		expect(toggle).toContain('aria-expanded="true"');
		expect(toggle).toContain('aria-controls="lq-left-sidebar"');
		expect(body).toContain('id="lq-left-sidebar"');
		expect(body).not.toContain('lq-shell-sidebar-strip');
	});

	it('collapses to a strip with the toggle (and the bell when Automations is on)', async () => {
		leftSidebarOpen.set(false);
		const body = html({ automations: true, notifications: await bellWith(4) });
		expect(tag(body, 'data-testid="lq-shell-sidebar"')).toContain('data-mode="collapsed"');
		const open = tag(body, 'data-testid="lq-shell-sidebar-open"');
		expect(open).toContain('aria-label="Open sidebar"');
		expect(open).toContain('aria-expanded="false"');
		expect(open).toContain('aria-controls="lq-left-sidebar"');
		expect(tag(body, 'data-testid="lq-shell-bell-strip"')).toContain(
			'aria-label="Notifications, 4 unread"'
		);
		expect(body).not.toContain('<nav');
		expect(body).not.toContain('id="lq-left-sidebar"');
	});

	it('opens over the page on a narrow screen, with a backdrop and a close toggle', () => {
		leftSidebarNarrow.set(true);
		leftSidebarOpen.set(true);
		const body = html();
		expect(tag(body, 'data-testid="lq-shell-sidebar"')).toContain('data-mode="overlay"');
		expect(body).toContain('lq-shell-sidebar-strip');
		expect(body).toContain('lq-shell-sidebar-backdrop');
		expect(tag(body, 'id="lq-left-sidebar"')).toContain('lq-sidebar-overlay');
		expect(tag(body, 'data-testid="lq-shell-sidebar-toggle"')).toContain(
			'aria-label="Close sidebar"'
		);
		expect(tag(body, 'data-testid="lq-shell-sidebar-open"')).toContain('aria-expanded="true"');
	});
});

describe('the notification list in the right sidebar', () => {
	it('shows the unread items, Mark shown read and the link to Automations', async () => {
		const bell = await bellWith(2);
		showRightSidebarOverlay({
			label: 'Notifications',
			component: NotificationsPanel,
			props: { bell }
		});
		const body = render(RightSidebar, { props: { pathname: '/lq-ai/chats' } }).body;
		expect(body).toMatch(/<aside[^>]*aria-label="Notifications"/);
		expect(body).toContain('data-testid="lq-shell-notifications-panel"');
		expect(body.match(/data-testid="lq-shell-notifications-item"/g)).toHaveLength(1);
		expect(body).toContain('MSA review finished');
		expect(body).toContain('2 unread, from your Automations runs');
		expect(body).toContain('data-testid="lq-shell-notifications-mark-all"');
		expect(body).toContain('aria-label="Mark read: MSA review finished"');
		expect(tag(body, 'data-testid="lq-shell-notifications-view-all"')).toContain(
			'href="/lq-ai/autonomous/notifications"'
		);
	});

	it('says so when there is nothing unread', async () => {
		const bell = createNotificationBell({
			listNotifications: async () => ({ notifications: [], total_count: 0, limit: 10, offset: 0 }),
			readNotification: async () => {
				throw new Error('no');
			}
		} as unknown as Parameters<typeof createNotificationBell>[0]);
		await bell.refresh();
		const body = render(NotificationsPanel, { props: { bell } }).body;
		expect(body).toContain('No unread notifications.');
		expect(body).not.toContain('lq-shell-notifications-mark-all');
	});
});

describe('the label rows, empty lists and the account row (S2-5)', () => {
	const listsWith = (state: Parameters<ReturnType<typeof createSidebarLists>['seed']>[0]) => {
		const lists = createSidebarLists(noFetch);
		lists.seed(state);
		return lists;
	};
	const labelRow = (body: string, label: string) => {
		const m = body.match(
			new RegExp(`<div class="lq-sidebar-label-row[^"]*">[\\s\\S]*?${label}[\\s\\S]*?</div>`)
		);
		expect(m, label).not.toBeNull();
		return m![0];
	};
	const accountRow = (body: string) =>
		body.match(/<a [^>]*data-nav-id="account"[^>]*>[\s\S]*?<\/a>/)![0];

	it('puts "All matters" and "All chats" as links on their label rows', () => {
		const body = html();
		const matters = labelRow(body, 'Matters');
		expect(matters).toContain('data-nav-id="all-matters"');
		expect(matters).toContain('href="/lq-ai/matters"');
		expect(matters).toContain('All matters');
		const chats = labelRow(body, 'Chats');
		expect(chats).toContain('data-nav-id="all-chats"');
		expect(chats).toContain('href="/lq-ai/chats?view=all"');
		// Each appears once: no full row is left in the list.
		expect(body.match(/data-nav-id="all-matters"/g)).toHaveLength(1);
		expect(body.match(/data-nav-id="all-chats"/g)).toHaveLength(1);
	});

	it('marks "All matters" current on the matters list', () => {
		const body = html({ pathname: '/lq-ai/matters' });
		expect(tag(body, 'data-nav-id="all-matters"')).toContain('aria-current="page"');
	});

	it('says so when a load succeeded with no matters and no chats', () => {
		const body = html({ lists: listsWith({ projects: [], chats: [], loadedAt: 1 }) });
		expect(body).toContain(
			'No matters yet. Keep a deal’s files, knowledge and chats together in one.'
		);
		expect(body).toContain('data-testid="lq-shell-matters-empty"');
		expect(body).toMatch(/<a href="\/lq-ai\/matters"[^>]*>New matter<\/a>/);
		expect(body).toContain('No chats yet.');
	});

	it('underlines a link inside the empty-list sentence, a cue besides colour (WCAG 1.4.1)', () => {
		const css = readFileSync(
			resolve(dirname(fileURLToPath(import.meta.url)), '../components/ShellSidebar.svelte'),
			'utf8'
		);
		const rule = css.match(/\n\t\.lq-sidebar-empty a \{([^}]*)\}/)?.[1] ?? '';
		expect(rule).toMatch(/text-decoration: underline;/);
	});

	it('says "No chats outside a matter." when the only chats shown are inside matters', () => {
		const body = html({
			lists: listsWith({
				projects: [project('m1', 'Kestrel', '2026-11-05T00:00:00Z')],
				chats: [chat('c1', 'Liability cap', 'm1', '2026-11-06T00:00:00Z')],
				loadedAt: 1
			})
		});
		expect(body).toContain('data-sidebar-chat="c1"');
		expect(body).toContain('No chats outside a matter.');
		expect(body).not.toContain('No chats yet.');
		expect(body).not.toContain('No matters yet.');
	});

	// Chats that were fetched but are never shown must not stop "No chats yet.".
	const kestrel = project('m1', 'Kestrel', '2026-11-05T00:00:00Z');
	it.each([
		[
			'a sandbox matter',
			[kestrel, { ...project('sb', 'Sandbox', '2026-11-07T00:00:00Z'), is_sandbox: true }],
			[chat('s1', 'Sandbox chat', 'sb', '2026-11-08T00:00:00Z')]
		],
		[
			'an archived matter',
			[kestrel, { ...project('ar', 'Old', '2026-11-07T00:00:00Z'), archived_at: '2026-11-07T00:00:00Z' }],
			[chat('a1', 'Old chat', 'ar', '2026-11-08T00:00:00Z')]
		],
		['a matter missing from the list', [kestrel], [chat('x1', 'Lost chat', 'gone', '2026-11-08T00:00:00Z')]],
		[
			'a matter past the cap',
			[
				...Array.from({ length: 5 }, (_, i) => project(`r${i}`, `Recent ${i}`, '2026-11-20T00:00:00Z')),
				project('old', 'Oldest', '2026-10-01T00:00:00Z')
			],
			[chat('p1', 'Past the cap', 'old', '2026-10-02T00:00:00Z')]
		]
	])('says "No chats yet." when the only chats are in %s', (_name, projects, chats) => {
		const body = html({ lists: listsWith({ projects, chats, loadedAt: 1 }) });
		expect(body).not.toContain('data-sidebar-chat=');
		expect(body).toContain('No chats yet.');
	});

	it('says "No chats yet." when the only chat the page knows is archived', () => {
		chatsStore.set([
			{ ...chat('z1', 'Archived', null, '2026-11-08T00:00:00Z'), archived_at: '2026-11-08T00:00:00Z' }
		]);
		const body = html({ lists: listsWith({ projects: [kestrel], chats: [], loadedAt: 1 }) });
		expect(body).not.toContain('data-sidebar-chat=');
		expect(body).toContain('No chats yet.');
	});

	it('shows nothing from, and no empty wording for, lists loaded for someone else', () => {
		const body = html({
			lists: listsWith({
				user: 'other',
				projects: [project('m9', 'Not yours', '2026-11-05T00:00:00Z')],
				chats: [],
				loadedAt: 1
			})
		});
		expect(body).not.toContain('data-sidebar-matter="m9"');
		expect(body).not.toContain('Not yours');
		expect(body).not.toContain('No matters yet.');
		expect(body).not.toContain('No chats yet.');
	});

	it('leaves out the matters list element when it has no rows', () => {
		const body = html({
			lists: listsWith({ status: 'error', projects: [], chats: [], loadedAt: 1 })
		});
		expect(body).not.toContain('aria-labelledby="lq-sidebar-label-matters"');
		expect(body).toContain('aria-labelledby="lq-sidebar-label-chats"');
	});

	it('shows no empty wording before the first load or beside the error line', () => {
		const pending = html({ lists: createSidebarLists(noFetch) });
		expect(pending).toContain('Loading matters…');
		expect(pending).not.toContain('No matters yet.');
		expect(pending).not.toContain('No chats yet.');

		const failed = html({
			lists: listsWith({ status: 'error', projects: [], chats: [], loadedAt: 1 })
		});
		expect(failed).toContain('lq-shell-lists-error');
		expect(failed).not.toContain('No matters yet.');
		expect(failed).not.toContain('No chats yet.');
	});

	it('shows the account row with initials, name and "Account settings"', () => {
		const row = accountRow(html({ user: { ...member, display_name: 'Ada King Lovelace' } }));
		// No aria-label: the name comes from the visible text itself, so it always contains it
		// (WCAG 2.5.3, axe label-content-name-mismatch); the initials badge is aria-hidden.
		expect(row).not.toContain('aria-label=');
		expect(row).toContain('href="/lq-ai/settings/account"');
		expect(row).toMatch(/<span class="lq-sidebar-initials[^"]*" aria-hidden="true">AL<\/span>/);
		expect(row).toContain('Ada King Lovelace');
		expect(row).toContain('Account settings');
	});

	it('falls back to the email on the account row when no name is set', () => {
		const row = accountRow(html());
		expect(row).not.toContain('aria-label=');
		expect(row).toContain('m@x');
		expect(row).toMatch(/aria-hidden="true">M<\/span>/);
	});
});

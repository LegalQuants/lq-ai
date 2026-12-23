import { describe, expect, it } from 'vitest';
import {
  ADMIN_AREAS,
  ADMIN_OVERVIEW_ROUTE,
  NAV,
  accountDisplay,
  activeAdminEntryFor,
  activeNavItemFor,
  allNavItems,
  isAdminPath,
  isNavItemVisible,
  showsAdminNavigation,
  visibleNav,
  type NavItemId,
  type TabVisibilityOpts,
  type User
} from '../nav';

const admin: User = { id: '1', email: 'a@x.io', is_admin: true, must_change_password: false, role: 'admin' };
const legacyAdmin: User = { id: '4', email: 'l@x.io', is_admin: true, must_change_password: false };
const member: User = { id: '2', email: 'm@x.io', is_admin: false, must_change_password: false, role: 'member' };
const viewer: User = { id: '3', email: 'v@x.io', is_admin: false, must_change_password: false, role: 'viewer' };
const users: Array<[string, User | null]> = [
  ['admin', admin],
  ['legacy admin', legacyAdmin],
  ['member', member],
  ['viewer', viewer],
  ['signed out', null]
];
const optsVariants: TabVisibilityOpts[] = [{}, { autonomousEnabled: false }, { autonomousEnabled: true }];

/**
 * Every route the old tab row offered (its `TABS`, removed with `tabs.ts`), so
 * nothing it reached becomes unreachable from the sidebar.
 */
const OLD_TAB_ROUTES = [
  '/lq-ai',
  '/lq-ai/chats',
  '/lq-ai/matters',
  '/lq-ai/skills',
  '/lq-ai/knowledge',
  '/lq-ai/playbooks',
  '/lq-ai/tabular',
  '/lq-ai/saved-prompts',
  '/lq-ai/learn',
  '/lq-ai/autonomous',
  // The old Admin tab opened the audit log; the Admin row now opens the
  // overview, and Admin's own navigation carries the audit log (below).
  '/lq-ai/admin'
];

describe('sidebar navigation model', () => {
  it('follows the redesign order: New, then Home, Tabular, Labs, Customise, matters, chats, foot', () => {
    expect(NAV.map((s) => s.id)).toEqual(['top', 'primary', 'matters', 'chats', 'foot']);
    expect(NAV[1].items.map((i) => i.id)).toEqual(['home', 'tabular', 'labs', 'customise']);
    expect(NAV[4].items.map((i) => i.id)).toEqual(['learn', 'trust', 'admin', 'account']);
  });

  it('groups Skills, Knowledge, Playbooks and Saved prompts under Customise', () => {
    const customise = NAV[1].items.find((i) => i.id === 'customise');
    expect(customise?.children?.map((c) => c.id)).toEqual(['skills', 'knowledge', 'playbooks', 'saved-prompts']);
  });

  it('has unique ids and only /lq-ai routes', () => {
    const items = allNavItems();
    const ids = items.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const item of items) expect(item.route === '/lq-ai' || item.route.startsWith('/lq-ai/')).toBe(true);
  });

  it('covers every destination the old tab row offered', () => {
    const navRoutes = new Set(allNavItems().map((i) => i.route));
    for (const route of OLD_TAB_ROUTES) expect(navRoutes.has(route), route).toBe(true);
  });

  it('carries each of those destinations on a row the person can see', () => {
    // A row's route, or the section it opens (All chats opens /lq-ai/chats).
    const reachable = (sections: ReturnType<typeof visibleNav>) =>
      new Set(allNavItems(sections).flatMap((i) => [i.route, ...(i.matches ? [i.matches] : [])]));
    const memberRoutes = reachable(visibleNav(member, { autonomousEnabled: true }));
    for (const route of OLD_TAB_ROUTES.filter((r) => r !== '/lq-ai/admin'))
      expect(memberRoutes.has(route), route).toBe(true);
    expect(memberRoutes.has('/lq-ai/admin')).toBe(false);
    expect(reachable(visibleNav(admin)).has('/lq-ai/admin')).toBe(true);
  });

  it('explains every placeholder route with a note', () => {
    for (const id of ['labs', 'admin'] as NavItemId[]) {
      const item = allNavItems().find((i) => i.id === id);
      expect(item?.note).toMatch(/P2\./);
    }
  });

  it('marks the Admin row current on the overview and on every Admin area', () => {
    expect(activeNavItemFor('/lq-ai/admin')).toBe('admin');
    for (const area of ADMIN_AREAS) expect(activeNavItemFor(area.route), area.route).toBe('admin');
    expect(activeNavItemFor('/lq-ai/administer')).toBe('home');
  });
});

describe("Admin's own navigation", () => {
  /** Every area the old Admin tab row (routes/lq-ai/admin/+layout.svelte) linked to, in its order. */
  const TAB_ROW = [
    '/lq-ai/admin/matters',
    '/lq-ai/admin/audit-log',
    '/lq-ai/admin/models',
    '/lq-ai/admin/provider-keys',
    '/lq-ai/admin/research-sources',
    '/lq-ai/admin/word-addin',
    '/lq-ai/admin/intake-bridges',
    '/lq-ai/admin/community-skills',
    '/lq-ai/admin/developer'
  ];

  it('carries every area of the tab row, in its order, and nothing else', () => {
    expect(ADMIN_AREAS.map((a) => a.route)).toEqual(TAB_ROW);
    expect(new Set(ADMIN_AREAS.map((a) => a.id)).size).toBe(ADMIN_AREAS.length);
    expect(ADMIN_OVERVIEW_ROUTE).toBe('/lq-ai/admin');
  });

  it('marks the overview current only on the overview itself', () => {
    expect(activeAdminEntryFor('/lq-ai/admin')).toBe('overview');
    expect(activeAdminEntryFor('/lq-ai/admin/')).toBe('overview');
    expect(activeAdminEntryFor('/lq-ai/admin/audit-log')).toBe('audit-log');
    expect(activeAdminEntryFor('/lq-ai/admin/models/anything')).toBe('models');
    expect(activeAdminEntryFor('/lq-ai/admin/modelsx')).toBeNull();
    expect(activeAdminEntryFor('/lq-ai/skills')).toBeNull();
  });

  it('replaces the main rows only on Admin pages and only for people who may see the Admin row', () => {
    for (const [name, user] of users) {
      const mayAdmin = name === 'admin' || name === 'legacy admin';
      expect(showsAdminNavigation('/lq-ai/admin', user), name).toBe(mayAdmin);
      expect(showsAdminNavigation('/lq-ai/admin/provider-keys', user), name).toBe(mayAdmin);
      expect(showsAdminNavigation('/lq-ai', user), name).toBe(false);
      expect(showsAdminNavigation('/lq-ai/administer', user), name).toBe(false);
      expect(isNavItemVisible('admin', user), name).toBe(mayAdmin);
    }
    // The admin role without the is_admin flag: the pages and the api turn this
    // person away, so no Admin navigation; the Admin row keeps main's rule.
    const roleOnly: User = { id: '5', email: 'r@x.io', is_admin: false, must_change_password: false, role: 'admin' };
    expect(showsAdminNavigation('/lq-ai/admin', roleOnly)).toBe(false);
    expect(showsAdminNavigation('/lq-ai/admin/audit-log', roleOnly)).toBe(false);
    expect(isNavItemVisible('admin', roleOnly)).toBe(true);
    expect(isAdminPath('/lq-ai/admin')).toBe(true);
    expect(isAdminPath('/lq-ai/admin/x')).toBe(true);
    expect(isAdminPath('/lq-ai/adminx')).toBe(false);
  });
});

describe('sidebar visibility', () => {
  it('shows Admin to admins only, including the legacy flag', () => {
    expect(isNavItemVisible('admin', admin)).toBe(true);
    expect(isNavItemVisible('admin', legacyAdmin)).toBe(true);
    expect(isNavItemVisible('admin', member)).toBe(false);
    expect(isNavItemVisible('admin', viewer)).toBe(false);
    expect(isNavItemVisible('admin', null)).toBe(false);
  });

  it('shows Labs only when the Autonomous opt-in is on, and treats unknown as off', () => {
    expect(isNavItemVisible('labs', member, { autonomousEnabled: true })).toBe(true);
    expect(isNavItemVisible('labs', member, { autonomousEnabled: false })).toBe(false);
    expect(isNavItemVisible('labs', member)).toBe(false);
    expect(isNavItemVisible('labs', admin)).toBe(false);
  });

  it('shows the core rows to every user', () => {
    for (const [, user] of users) {
      for (const opts of optsVariants) {
        for (const id of [
          'new',
          'home',
          'tabular',
          'customise',
          'skills',
          'knowledge',
          'playbooks',
          'saved-prompts',
          'all-matters',
          'all-chats',
          'learn',
          'trust',
          'account'
        ] as NavItemId[]) {
          expect(isNavItemVisible(id, user, opts), id).toBe(true);
        }
      }
    }
  });

  it('keeps the old tab row gates: Admin by role, Labs by the opt-in, for every user', () => {
    for (const [name, user] of users) {
      const isAdmin = name === 'admin' || name === 'legacy admin';
      for (const opts of optsVariants) {
        expect(isNavItemVisible('admin', user, opts), name).toBe(isAdmin);
        expect(isNavItemVisible('labs', user, opts), name).toBe(opts.autonomousEnabled === true);
      }
    }
  });

  it('drops hidden rows and keeps section order', () => {
    const memberNav = visibleNav(member);
    expect(memberNav.map((s) => s.id)).toEqual(['top', 'primary', 'matters', 'chats', 'foot']);
    expect(memberNav[1].items.map((i) => i.id)).toEqual(['home', 'tabular', 'customise']);
    expect(memberNav[4].items.map((i) => i.id)).toEqual(['learn', 'trust', 'account']);

    const adminNav = visibleNav(admin, { autonomousEnabled: true });
    expect(adminNav[1].items.map((i) => i.id)).toEqual(['home', 'tabular', 'labs', 'customise']);
    expect(adminNav[4].items.map((i) => i.id)).toEqual(['learn', 'trust', 'admin', 'account']);
  });

  it('returns false for an unknown id', () => {
    expect(isNavItemVisible('nope' as NavItemId, admin)).toBe(false);
  });
});

describe('activeNavItemFor', () => {
  it.each([
    ['/lq-ai', 'home'],
    ['/lq-ai/', 'home'],
    ['/lq-ai/chats', 'all-chats'],
    ['/lq-ai/matters', 'all-matters'],
    ['/lq-ai/matters/m1', 'all-matters'],
    ['/lq-ai/skills/s1/edit', 'skills'],
    ['/lq-ai/knowledge', 'knowledge'],
    ['/lq-ai/playbooks/easy', 'playbooks'],
    ['/lq-ai/saved-prompts', 'saved-prompts'],
    ['/lq-ai/tabular/bulk-ops/op1', 'tabular'],
    ['/lq-ai/learn/how', 'learn'],
    ['/lq-ai/trust', 'trust'],
    ['/lq-ai/autonomous/schedules', 'labs'],
    ['/lq-ai/admin/models', 'admin'],
    ['/lq-ai/admin/audit-log', 'admin'],
    ['/lq-ai/settings/appearance', 'account'],
    ['/lq-ai/settings/account', 'account'],
    ['/lq-ai/word-addin/oauth-start', 'home']
  ])('%s → %s', (pathname, expected) => {
    expect(activeNavItemFor(pathname)).toBe(expected);
  });

  it('returns null on the routes without the shell', () => {
    expect(activeNavItemFor('/lq-ai/login')).toBeNull();
    expect(activeNavItemFor('/lq-ai/change-password')).toBeNull();
  });
});

describe('accountDisplay', () => {
  it('uses the name, with the first and last initials', () => {
    expect(accountDisplay({ ...member, display_name: '  Ada King Lovelace ' })).toEqual({
      name: 'Ada King Lovelace',
      initials: 'AL'
    });
    expect(accountDisplay({ ...member, display_name: 'ada' })).toEqual({ name: 'ada', initials: 'A' });
  });

  it('falls back to the email when no name is set', () => {
    expect(accountDisplay(member)).toEqual({ name: 'm@x.io', initials: 'M' });
    expect(accountDisplay({ ...member, display_name: '   ' })).toEqual({ name: 'm@x.io', initials: 'M' });
    expect(accountDisplay({ ...member, display_name: null })).toEqual({ name: 'm@x.io', initials: 'M' });
  });

  it.each([
    ['Avery Lim (Legal)', 'AL'],
    ['élodie', 'É'],
    ['🇸🇬 Tan Wei', 'TW'],
    ['Wei 🇸🇬', 'W'],
    ['Dr. Ada Lovelace, KC', 'DK'],
    ['ß ß', 'SS']
  ])('takes initials from words with a letter: %s → %s', (displayName, initials) => {
    expect(accountDisplay({ ...member, display_name: displayName })?.initials).toBe(initials);
  });

  it('never puts more than two characters on the badge', () => {
    for (const displayName of ['ß ß', 'ß', 'ǈubica ǈ', 'élodie émile']) {
      const initials = accountDisplay({ ...member, display_name: displayName })!.initials;
      const shown = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(initials));
      expect(shown.length, displayName).toBeLessThanOrEqual(2);
    }
    expect(accountDisplay({ ...member, display_name: 'élodie' })?.initials).toBe('É');
  });

  it('treats a name with no letter or digit as unset', () => {
    for (const displayName of ['\u200b', '\u200b\u200b ', '...', '🇸🇬']) {
      expect(accountDisplay({ ...member, display_name: displayName }), JSON.stringify(displayName)).toEqual({
        name: 'm@x.io',
        initials: 'M'
      });
    }
  });

  it('is empty when nobody is signed in', () => {
    expect(accountDisplay(null)).toBeNull();
  });
});

/**
 * Sidebar navigation model for the redesigned LQ.AI shell.
 *
 * Data only. The left sidebar (`components/ShellSidebar.svelte`; interface-
 * redesign work plan, Annex B item P1.3) renders from `NAV`. It replaced the
 * old tab row, whose files are gone; the visibility rule below is the one the
 * tab row enforced (admin-only rows, the Autonomous opt-in), and `nav.test.ts`
 * pins every route the tab row offered, so nothing it reached is lost.
 *
 * The order and grouping follow the redesign decisions (CHANGES.md): C7 the
 * order, C8 Customise, C10 matters and chats in the sidebar, C11 "New" at the
 * top, C31 Trust & Privacy at the foot, C33 Labs. Rows whose destination does
 * not exist yet point at today's nearest route and carry a `note` naming the
 * Annex B item that replaces the placeholder.
 */

/** The fields of the signed-in user that navigation reads. */
export interface User {
  id: string;
  email: string;
  /** Shown on the account row; the email stands in when it is missing. */
  display_name?: string | null;
  is_admin: boolean;
  must_change_password: boolean;
  role?: 'admin' | 'member' | 'viewer';
}

/**
 * What the sidebar's account row shows (C30): the person's name, or their
 * email when no name is set, and up to two initials for the round badge.
 *
 * A name with no letter or digit (blank, punctuation, a zero-width space) is
 * treated as unset. Initials come from the first and last words that contain
 * a letter, each word's first letter (so "(Legal)" gives "L" and a flag emoji
 * is skipped); they are uppercased and capped at two characters as seen
 * (graphemes), so "ß" or an accented letter never spills over the badge.
 * Titles are not parsed: "Dr. Ada Lovelace, KC" gives "DK".
 */
export function accountDisplay(user: User | null): { name: string; initials: string } | null {
  if (!user) return null;
  const raw = user.display_name ?? '';
  const displayName = /[\p{L}\p{N}]/u.test(raw) ? raw.trim() : '';
  const name = displayName || user.email;
  const words = displayName.split(/\s+/).filter((w) => /\p{L}/u.test(w));
  const firstLetter = (text: string) => graphemes(text).find((g) => /\p{L}/u.test(g)) ?? '';
  const letters =
    words.length === 0
      ? firstLetter(user.email)
      : words.length === 1
        ? firstLetter(words[0])
        : firstLetter(words[0]) + firstLetter(words[words.length - 1]);
  const initials = graphemes(letters.toUpperCase()).slice(0, 2).join('');
  return { name, initials: initials || '?' };
}

/** User-perceived characters; code points where `Intl.Segmenter` is missing. */
function graphemes(text: string): string[] {
  const Segmenter = (
    Intl as unknown as {
      Segmenter?: new (
        locale?: string,
        opts?: { granularity: 'grapheme' }
      ) => { segment(s: string): Iterable<{ segment: string }> };
    }
  ).Segmenter;
  if (typeof Segmenter !== 'function') return Array.from(text);
  return Array.from(new Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (s) => s.segment);
}

export interface TabVisibilityOpts {
  autonomousEnabled?: boolean;
}

/**
 * Who may see a navigation entry.
 *
 * - `all`: every signed-in user.
 * - `admin`: users with the admin role (or the legacy `is_admin` flag).
 * - `autonomous`: only when the Autonomous opt-in is on. Callers pass the
 *   value from the preferences store; the store never trusts a cached value
 *   for this flag, and neither does this rule, which treats "unknown" as off.
 */
export type VisibilityRule = 'all' | 'admin' | 'autonomous';

export function isVisibleUnder(
  rule: VisibilityRule,
  user: User | null,
  opts: TabVisibilityOpts = {}
): boolean {
  if (rule === 'autonomous') return opts.autonomousEnabled === true;
  if (rule === 'admin') return user?.role === 'admin' || user?.is_admin === true;
  return true;
}

export const ALL_CHATS_HREF = '/lq-ai/chats?view=all';

export type NavSectionId = 'top' | 'primary' | 'matters' | 'chats' | 'foot';

export type NavItemId =
  | 'new'
  | 'home'
  | 'tabular'
  | 'labs'
  | 'customise'
  | 'skills'
  | 'knowledge'
  | 'playbooks'
  | 'saved-prompts'
  | 'all-matters'
  | 'all-chats'
  | 'learn'
  | 'trust'
  | 'admin'
  | 'account';

export interface NavItem {
  id: NavItemId;
  label: string;
  route: string;
  visibility: VisibilityRule;
  /**
   * Route prefix that marks the row active, when it differs from `route`: a row
   * that opens one page of a section is active for the whole section.
   */
  matches?: string;
  /** Rows shown under an expanding group. A group is active when a child is. */
  children?: readonly NavItem[];
  /** Why the route or label is provisional, and which work item settles it. */
  note?: string;
}

export interface NavSection {
  id: NavSectionId;
  items: readonly NavItem[];
}

const customise: readonly NavItem[] = [
  { id: 'skills', label: 'Skills', route: '/lq-ai/skills', visibility: 'all' },
  { id: 'knowledge', label: 'Knowledge', route: '/lq-ai/knowledge', visibility: 'all' },
  { id: 'playbooks', label: 'Playbooks', route: '/lq-ai/playbooks', visibility: 'all' },
  { id: 'saved-prompts', label: 'Saved prompts', route: '/lq-ai/saved-prompts', visibility: 'all' }
];

export const NAV: readonly NavSection[] = [
  {
    id: 'top',
    items: [
      {
        id: 'new',
        label: 'New',
        route: '/lq-ai/chats',
        visibility: 'all',
        note: 'C11. Opens a new chat; the chat screen itself is P2.1.'
      }
    ]
  },
  {
    id: 'primary',
    items: [
      { id: 'home', label: 'Home', route: '/lq-ai', visibility: 'all' },
      { id: 'tabular', label: 'Tabular', route: '/lq-ai/tabular', visibility: 'all' },
      {
        id: 'labs',
        label: 'Labs',
        route: '/lq-ai/autonomous',
        visibility: 'autonomous',
        note:
          'C33. Placeholder route: P2.8 adds /lq-ai/labs. Visibility follows the Autonomous opt-in until the Labs ADR rules on per-lab switches (F5).'
      },
      {
        id: 'customise',
        label: 'Customise',
        route: '/lq-ai/skills',
        visibility: 'all',
        children: customise,
        note: 'C8. An expanding group, not a page; its route is the first child.'
      }
    ]
  },
  {
    id: 'matters',
    items: [
      {
        id: 'all-matters',
        label: 'All matters',
        route: '/lq-ai/matters',
        visibility: 'all',
        note: 'C10. A link beside the Matters label; recent matters with their chats are listed below it (P1.3, S2-5).'
      }
    ]
  },
  {
    id: 'chats',
    items: [
      {
        id: 'all-chats',
        label: 'All chats',
        route: ALL_CHATS_HREF,
        matches: '/lq-ai/chats',
        visibility: 'all',
        note: 'C10. A link beside the Chats label; chats outside a matter are listed below it (P1.3, S2-5).'
      }
    ]
  },
  {
    id: 'foot',
    items: [
      { id: 'learn', label: 'Learn', route: '/lq-ai/learn', visibility: 'all' },
      { id: 'trust', label: 'Trust & Privacy', route: '/lq-ai/trust', visibility: 'all', note: 'C31.' },
      {
        id: 'admin',
        label: 'Admin',
        route: '/lq-ai/admin',
        visibility: 'admin',
        note: 'C54. Opens the Admin overview (P2.10); on Admin pages the sidebar shows Admin’s own navigation.'
      },
      {
        id: 'account',
        label: 'Account settings',
        route: '/lq-ai/settings/account',
        matches: '/lq-ai/settings',
        visibility: 'all',
        note: 'C30. Replaces the old top bar’s Appearance shortcut; Appearance stays a tab of this page.'
      }
    ]
  }
];

/** Every item, groups and their children alike, in sidebar order. */
export function allNavItems(sections: readonly NavSection[] = NAV): NavItem[] {
  const out: NavItem[] = [];
  for (const section of sections) {
    for (const item of section.items) {
      out.push(item);
      if (item.children) out.push(...item.children);
    }
  }
  return out;
}

export function findNavItem(id: NavItemId): NavItem | undefined {
  return allNavItems().find((item) => item.id === id);
}

export function isNavItemVisible(id: NavItemId, user: User | null, opts: TabVisibilityOpts = {}): boolean {
  const item = findNavItem(id);
  if (!item) return false;
  return isVisibleUnder(item.visibility, user, opts);
}

/**
 * The sections and rows this user may see, in order. Sections with nothing
 * visible are dropped; a group keeps only its visible children and is dropped
 * when none remain.
 */
export function visibleNav(user: User | null, opts: TabVisibilityOpts = {}): NavSection[] {
  const sections: NavSection[] = [];
  for (const section of NAV) {
    const items: NavItem[] = [];
    for (const item of section.items) {
      if (!isVisibleUnder(item.visibility, user, opts)) continue;
      if (item.children) {
        const children = item.children.filter((child) => isVisibleUnder(child.visibility, user, opts));
        if (children.length === 0) continue;
        items.push({ ...item, children });
      } else {
        items.push(item);
      }
    }
    if (items.length > 0) sections.push({ id: section.id, items });
  }
  return sections;
}

/**
 * The row whose route is the deepest prefix of `pathname`, or null on the
 * routes that render without the shell (sign-in, forced password change).
 * Anything under /lq-ai that no row claims is Home, as it was for the old tab
 * row. Rows that share a route (New and All chats) resolve to the list row.
 */
export function activeNavItemFor(pathname: string): NavItemId | null {
  if (pathname === '/lq-ai/login' || pathname === '/lq-ai/change-password') return null;
  if (pathname === '/lq-ai' || pathname === '/lq-ai/') return 'home';

  let best: { id: NavItemId; prefix: string } | null = null;
  for (const item of allNavItems()) {
    if (item.id === 'home' || item.id === 'new' || item.children) continue;
    const prefix = item.matches ?? item.route;
    if (pathname === prefix || pathname.startsWith(prefix + '/')) {
      if (!best || prefix.length > best.prefix.length) best = { id: item.id, prefix };
    }
  }
  return best?.id ?? 'home';
}

// ── Admin's own navigation (C54; ADR 0045 §6; interface-redesign P2.10) ──

/** The Admin overview: one status line per area. */
export const ADMIN_OVERVIEW_ROUTE = '/lq-ai/admin';

export type AdminAreaId =
  | 'matters'
  | 'audit-log'
  | 'models'
  | 'provider-keys'
  | 'research-sources'
  | 'word-addin'
  | 'intake-bridges'
  | 'community-skills'
  | 'developer';

export interface AdminArea {
  id: AdminAreaId;
  label: string;
  route: string;
}

/**
 * Admin's areas, in the order the old tab row had them (the boards' order,
 * with Matter access first and Community skills before Developer support,
 * neither of which has a board). Admin › Labs (#49) is not here: it has no
 * route or api yet (F6, the Labs ADR).
 */
export const ADMIN_AREAS: readonly AdminArea[] = [
  { id: 'matters', label: 'Matter access', route: '/lq-ai/admin/matters' },
  { id: 'audit-log', label: 'Audit log', route: '/lq-ai/admin/audit-log' },
  { id: 'models', label: 'Models', route: '/lq-ai/admin/models' },
  { id: 'provider-keys', label: 'Provider keys', route: '/lq-ai/admin/provider-keys' },
  { id: 'research-sources', label: 'Research sources', route: '/lq-ai/admin/research-sources' },
  { id: 'word-addin', label: 'Word add-in', route: '/lq-ai/admin/word-addin' },
  { id: 'intake-bridges', label: 'Intake bridges', route: '/lq-ai/admin/intake-bridges' },
  { id: 'community-skills', label: 'Community skills', route: '/lq-ai/admin/community-skills' },
  { id: 'developer', label: 'Developer support', route: '/lq-ai/admin/developer' }
];

/**
 * Which Admin entry is current: 'overview' only on the overview itself (it
 * is a prefix of every area, so never by prefix), an area on its route and
 * below it, null anywhere else.
 */
export function activeAdminEntryFor(pathname: string): 'overview' | AdminAreaId | null {
  const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (path === ADMIN_OVERVIEW_ROUTE) return 'overview';
  for (const area of ADMIN_AREAS) {
    if (path === area.route || path.startsWith(area.route + '/')) return area.id;
  }
  return null;
}

/** Whether `pathname` is the overview or under it. */
export function isAdminPath(pathname: string): boolean {
  return pathname === ADMIN_OVERVIEW_ROUTE || pathname.startsWith(ADMIN_OVERVIEW_ROUTE + '/');
}

/**
 * Whether the left sidebar shows Admin's own navigation instead of the main
 * rows: on Admin pages, for people with the `is_admin` flag, the rule the
 * Admin pages and the api apply. Everyone else on an Admin address keeps the
 * main sidebar and the old tab row, as before. A person with the admin role
 * but not the flag still sees the main sidebar's Admin row (`isVisibleUnder`,
 * unchanged); that mismatch is left for the maintainer.
 */
export function showsAdminNavigation(pathname: string, user: User | null): boolean {
  return isAdminPath(pathname) && user?.is_admin === true;
}

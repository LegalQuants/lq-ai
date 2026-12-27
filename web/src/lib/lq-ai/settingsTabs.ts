/**
 * The tabs of Account settings (interface-redesign Stage 2, P2.11; boards
 * #45 and #46, C30): a pill row across the top of the page in place of the
 * old vertical navigation.
 *
 * Appearance comes first, then Account. Autonomous stays as the third tab
 * until Labs replaces it (Stage 3; F5): its opt-in switch must stay
 * reachable where main has it.
 */

export interface SettingsTab {
	href: string;
	label: string;
	/** Whether this tab is the page being shown (it gets `aria-current="page"`). */
	current: boolean;
}

export const SETTINGS_TABS: readonly { href: string; label: string }[] = [
	{ href: '/lq-ai/settings/appearance', label: 'Appearance' },
	{ href: '/lq-ai/settings/account', label: 'Account' },
	{ href: '/lq-ai/settings/autonomous', label: 'Autonomous' }
];

/**
 * The tabs for a pathname, with the current one marked. A tab is current on
 * its own path and below it, never on a path that merely starts with the
 * same letters (`/lq-ai/settings/accounts` is not Account).
 */
export function settingsTabs(pathname: string): SettingsTab[] {
	return SETTINGS_TABS.map((tab) => ({
		...tab,
		current: pathname === tab.href || pathname.startsWith(`${tab.href}/`)
	}));
}

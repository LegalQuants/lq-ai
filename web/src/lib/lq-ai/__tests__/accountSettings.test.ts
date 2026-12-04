/**
 * Account settings (interface-redesign Stage 2, P2.11; boards #45 and #46,
 * C30): a pill tab row across the top in place of the vertical navigation,
 * the theme first in Appearance with the older options kept below it, and
 * the Account sections as the board lists them.
 *
 * The layout reads `$app/stores`, so it is not rendered here: its tab logic
 * is a pure function tested directly, and a source check holds the layout to
 * it. The two pages render on the server.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import AccountPage from '../../../routes/lq-ai/settings/account/+page.svelte';
import AppearancePage from '../../../routes/lq-ai/settings/appearance/+page.svelte';
import { SETTINGS_TABS, settingsTabs } from '../settingsTabs';

const here = dirname(fileURLToPath(import.meta.url));
const layout = readFileSync(resolve(here, '../../../routes/lq-ai/settings/+layout.svelte'), 'utf8');

/** Svelte's hydration markers are not markup. */
const strip = (body: string): string => body.replace(/<!--[[\]!]?-?\d*-->/g, '');

const appearance = strip(render(AppearancePage).body);
const account = strip(render(AccountPage).body);

describe('the tab row', () => {
	it('lists Appearance, Account and Autonomous, in that order', () => {
		expect(SETTINGS_TABS.map((t) => t.label)).toEqual(['Appearance', 'Account', 'Autonomous']);
		expect(SETTINGS_TABS.map((t) => t.href)).toEqual([
			'/lq-ai/settings/appearance',
			'/lq-ai/settings/account',
			'/lq-ai/settings/autonomous'
		]);
	});

	it('marks exactly the tab being shown', () => {
		for (const tab of SETTINGS_TABS) {
			const current = settingsTabs(tab.href).filter((t) => t.current);
			expect(current.map((t) => t.href)).toEqual([tab.href]);
		}
		expect(settingsTabs('/lq-ai/settings/account/sessions').find((t) => t.current)?.label).toBe(
			'Account'
		);
	});

	it('marks no tab on a path that only shares its first letters', () => {
		expect(settingsTabs('/lq-ai/settings/accounts').some((t) => t.current)).toBe(false);
		expect(settingsTabs('/lq-ai/settings').some((t) => t.current)).toBe(false);
	});

	it('is a row of pills in the layout, not the old vertical navigation', () => {
		expect(layout).toContain('settingsTabs($page.url.pathname)');
		expect(layout).toContain('aria-label="Account settings sections"');
		expect(layout).toContain("aria-current={tab.current ? 'page' : undefined}");
		expect(layout).not.toContain('settings-nav');
		const row = layout.match(/\.settings-tabs\s*\{([^}]+)\}/)?.[1] ?? '';
		expect(row).toContain('flex-wrap: wrap');
		const tab = layout.match(/\.settings-tab\s*\{([^}]+)\}/)?.[1] ?? '';
		expect(tab).toContain('border-radius: var(--lq-radius-pill)');
		expect(tab).toContain('height: 32px');
	});

	it('keeps the header title "Account settings"', () => {
		expect(layout).toMatch(/usePageShell\(\{\s*title:\s*'Account settings'\s*\}\)/);
	});
});

describe('Appearance', () => {
	it('puts the theme first and keeps every older option below it', () => {
		const theme = appearance.indexOf('data-testid="lq-theme-choice"');
		expect(theme).toBeGreaterThan(-1);
		const older = [
			'>Featured tools<',
			'>Workspace layout<',
			'>Trust pills<',
			'>Provenance pills<',
			'data-testid="lq-ai-auto-enhance-toggle"',
			'data-testid="lq-ai-capture-affordance-toggle"'
		];
		for (const marker of older) {
			const at = appearance.indexOf(marker);
			expect(at, marker).toBeGreaterThan(theme);
		}
	});

	it('names the section for screen readers only; the tab row shows it', () => {
		expect(appearance).toMatch(/<h2 class="lq-title sr-only[^"]*"[^>]*>Appearance<\/h2>/);
	});

	it('labels the older options in sentence case', () => {
		const group = readFileSync(resolve(here, '../components/SettingsToggleGroup.svelte'), 'utf8');
		expect(group).not.toContain('transform="uppercase"');
	});
});

describe('Account', () => {
	const headings = [...account.matchAll(/<h3\b[^>]*>([^<]+)<\/h3>/g)].map((m) => m[1].trim());

	it('lists the four sections as the board does, with no "Your data" wrapper', () => {
		expect(headings).toEqual([
			'Multi-factor authentication',
			'Password',
			'Export my data',
			'Delete my account'
		]);
		expect(account).not.toContain('Your data');
		expect(account).toMatch(/<h2 class="lq-title sr-only[^"]*"[^>]*>Account<\/h2>/);
	});

	it('uses the board’s wording', () => {
		expect(account).toContain('Protect your account with an authenticator app');
		expect(account).toContain(
			'Change your sign-in password. You will be signed out of every session afterwards.'
		);
		expect(account).toContain('Download a copy of all your data: chats, files, skills and account');
		expect(account).toContain('You can cancel during a grace period by signing back in.');
		expect(account).toContain('>Not enabled</span>');
		expect(account).toMatch(/>\s*Delete my account…\s*</);
	});

	it('draws Change password and Export my data as the same 32 px outline pill', () => {
		const page = readFileSync(
			resolve(here, '../../../routes/lq-ai/settings/account/+page.svelte'),
			'utf8'
		);
		const panel = readFileSync(resolve(here, '../components/AccountExportDeletePanel.svelte'), 'utf8');
		for (const source of [page, panel]) {
			const rule = source.match(/\.lq-btn-secondary\s*\{([^}]+)\}/)?.[1] ?? '';
			expect(rule).toContain('height: 32px');
			expect(rule).toContain('border: 1px solid var(--lq-border)');
			expect(rule).toContain('color: var(--lq-text)');
		}
	});

	it('still links Password to the change-password page', () => {
		expect(account).toMatch(/<a href="\/lq-ai\/change-password"[^>]*>Change password<\/a>/);
	});
});

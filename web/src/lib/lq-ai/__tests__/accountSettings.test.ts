/**
 * Account settings (interface-redesign Stage 2, P2.11; boards #45 and #46,
 * C30): a pill tab row across the top in place of the vertical navigation,
 * the theme first in Appearance with the two device options below it (the
 * four older options removed by the committee on 13 December 2026), and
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
	it('puts the theme first and keeps the two device options below it', () => {
		const theme = appearance.indexOf('data-testid="lq-theme-choice"');
		expect(theme).toBeGreaterThan(-1);
		for (const marker of [
			'data-testid="lq-ai-auto-enhance-toggle"',
			'data-testid="lq-ai-capture-affordance-toggle"'
		]) {
			const at = appearance.indexOf(marker);
			expect(at, marker).toBeGreaterThan(theme);
		}
	});

	it('no longer offers the four older options (Q5, committee 13 December 2026)', () => {
		for (const label of ['Featured tools', 'Workspace layout', 'Trust pills', 'Provenance pills'])
			expect(appearance, label).not.toContain(label);
		expect(appearance).not.toContain('<fieldset');
		expect(appearance).not.toContain('Brave choices are on by default');
	});

	it('names the section for screen readers only; the tab row shows it', () => {
		expect(appearance).toMatch(/<h2 class="lq-title sr-only[^"]*"[^>]*>Appearance<\/h2>/);
	});
});

describe('the delete dialog’s focus', () => {
	// No DOM here, so the wiring is pinned in source; the Cypress case drives it.
	const panel = readFileSync(
		resolve(here, '../components/AccountExportDeletePanel.svelte'),
		'utf8'
	);

	it('keeps the trigger mounted while the dialog is open', () => {
		expect(panel).toContain(
			"{:else if deleteState.kind === 'idle' || deleteState.kind === 'confirm'}"
		);
		expect(panel).toContain('bind:this={deleteTrigger}');
	});

	it('moves focus into the dialog on opening and back to the trigger on closing', () => {
		const body = (name: string): string =>
			panel.match(new RegExp(`function ${name}\\(\\) \\{([\\s\\S]*?)\\n\\t\\}`))?.[1] ?? '';
		expect(body('openConfirm')).toMatch(/await tick\(\);\s*confirmInput\?\.focus\(\);/);
		expect(body('closeConfirm')).toMatch(/await tick\(\);\s*deleteTrigger\?\.focus\(\);/);
		expect(panel).toContain('bind:this={confirmInput}');
	});

	it('makes the panel, and the trigger in it, inert while the dialog is open', () => {
		expect(panel).toContain(`<div class="aed-panel" inert={deleteState.kind === 'confirm'}>`);
		// The dialog itself sits after the panel, so inert does not reach it.
		expect(panel.indexOf('class="aed-panel"')).toBeLessThan(panel.indexOf('role="dialog"'));
		expect(panel.lastIndexOf('</div>\n\n<!-- ── Confirmation modal')).toBeGreaterThan(-1);
	});

	it('keeps Tab inside the dialog and handles Escape on the window (W099)', () => {
		expect(panel).toContain('<svelte:window on:keydown={handleWindowKeydown} />');
		expect(panel).toContain('<svelte:document on:focusin={handleDocumentFocusin} />');
		expect(panel).toMatch(
			/function handleWindowKeydown[\s\S]*?if \(deleteState\.kind !== 'confirm'\) return;[\s\S]*?modalKeyAction\(e\.key, e\.shiftKey, dialogFocusables\(\), current\)[\s\S]*?if \(action\.close\) \{\s*e\.preventDefault\(\);\s*void closeConfirm\(\);\s*\} else if \(action\.focus\) \{\s*e\.preventDefault\(\);\s*action\.focus\.focus\(\);/
		);
		expect(panel).toMatch(
			/function handleDocumentFocusin[\s\S]*?confirmDialog\.contains\(e\.target\)\) return;\s*confirmInput\?\.focus\(\);/
		);
		expect(panel).toContain('bind:this={confirmDialog}');
		// Escape no longer depends on focus being inside the dialog element.
		expect(panel).not.toMatch(/on:keydown=\{\(e\) => e\.key === 'Escape' && closeConfirm\(\)\}/);
	});
});

describe('the export poll', () => {
	const panel = readFileSync(
		resolve(here, '../components/AccountExportDeletePanel.svelte'),
		'utf8'
	);

	it('forgets a job that is still not done when polling gives up', () => {
		expect(panel).toMatch(
			/if \(pollCount > MAX_POLLS\) \{\s*(?:\/\/[^\n]*\s*)*stopPolling\(\);\s*if \(userId\) forgetExportJob\(userId, jobId\);\s*exportState = \{ kind: 'failed' \};/
		);
	});
});

describe('Account', () => {
	const headings = [...account.matchAll(/<h3\b[^>]*>([^<]+)<\/h3>/g)].map((m) => m[1].trim());

	it('lists Sign out, then the four sections as the board does, with no "Your data" wrapper', () => {
		expect(headings).toEqual([
			'Sign out',
			'Multi-factor authentication',
			'Password',
			'Export my data',
			'Delete my account'
		]);
		expect(account).not.toContain('Your data');
		expect(account).toMatch(/<h2 class="lq-title sr-only[^"]*"[^>]*>Account<\/h2>/);
	});

	it('uses the board’s wording, except where the export would promise what it does not do', () => {
		expect(account).toContain('Protect your account with an authenticator app');
		expect(account).toContain(
			'Change your sign-in password. You will be signed out of every session afterwards.'
		);
		// The export holds the person's own skills, not team skills, so a bare "skills" would
		// promise too much. The link lasts at most 24 hours or until the bundle expires
		// (api/app/workers/user_export.py).
		expect(account).toContain(
			'Download a copy of your chats, files, matters, knowledge bases and saved skill work. The download link works for up to 24 hours.'
		);
		expect(account).not.toContain('Exports expire after 24 hours');
		expect(account).not.toMatch(/chats, files, skills/);
		expect(account).toContain(
			'To cancel during the grace period, sign in, open Account settings and select Cancel deletion.'
		);
		expect(account).toContain('>Not enabled</span>');
		expect(account).toMatch(/>\s*Delete my account…\s*</);
	});

	it('draws every section button as a 32 px pill: outlined, filled for MFA, red for delete', () => {
		const read = (path: string): string => readFileSync(resolve(here, path), 'utf8');
		const rule = (source: string, name: string): string =>
			source.match(new RegExp(`\\.${name}\\s*\\{([^}]+)\\}`))?.[1] ?? '';
		const actions = [...account.matchAll(/<(?:button|a)\b([^>]*)>\s*([^<]+?)\s*<\//g)];
		for (const [label, expected] of [
			['Sign out', 'lq-btn-secondary'],
			['Change password', 'lq-btn-secondary'],
			['Export my data', 'lq-btn-secondary'],
			['Set up MFA', 'lq-btn-primary'],
			['Delete my account…', 'lq-btn-danger']
		]) {
			const attrs = actions.find(([, , text]) => text === label)?.[1];
			expect(attrs?.match(/class="([^"]+)"/)?.[1].split(/\s+/), label).toContain(expected);
		}
		const page = read('../../../routes/lq-ai/settings/account/+page.svelte');
		const panel = read('../components/AccountExportDeletePanel.svelte');
		const mfa = read('../components/MfaEnrollmentPanel.svelte');
		for (const source of [page, panel, mfa]) {
			const outline = rule(source, 'lq-btn-secondary');
			expect(outline).toContain('height: 32px');
			expect(outline).toContain('border-radius: var(--lq-radius-pill)');
			expect(outline).toContain('border: 1px solid var(--lq-border)');
			expect(outline).toContain('color: var(--lq-text)');
		}
		const filled = rule(mfa, 'lq-btn-primary');
		expect(filled).toContain('height: 32px');
		expect(filled).toContain('border-radius: var(--lq-radius-pill)');
		expect(filled).toContain('background: var(--lq-accent)');
		const danger = rule(panel, 'lq-btn-danger');
		expect(danger).toContain('height: 32px');
		expect(danger).toContain('border-radius: var(--lq-radius-pill)');
		expect(danger).toContain('color: var(--lq-error)');
	});

	it('still links Password to the change-password page', () => {
		expect(account).toMatch(/<a href="\/lq-ai\/change-password"[^>]*>Change password<\/a>/);
	});
});

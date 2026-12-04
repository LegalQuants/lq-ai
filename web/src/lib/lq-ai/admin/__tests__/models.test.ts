import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';

import type { Alias, ProviderKeyStatus } from '../../api/admin';
import AliasTable from '../../components/AliasTable.svelte';
import { aliasDeleteConfirmTitle } from '../overview';

const alias = (name: string, provider: string): Alias => ({ name, provider, model: 'model-x', fallback: [] });
const key = (provider: string, configured: boolean): ProviderKeyStatus => ({
	provider,
	type: 'openai',
	configured,
	last4: null,
	source: null
});
const ALIASES = [
	alias('smart', 'ollama-local'),
	alias('embedding-with-a-very-long-alias-name-that-keeps-going', 'openai-prod')
];
const KEYS = [key('ollama-local', true), key('openai-prod', false)];

function html(props: Record<string, unknown>): string {
	return render(AliasTable, { props: { aliases: ALIASES, ...props } }).body;
}

function row(body: string, name: string): string {
	const start = body.indexOf(`data-alias-name="${name}"`);
	expect(start).toBeGreaterThan(-1);
	return body.slice(start, body.indexOf('</tr>', start));
}

describe('AliasTable (server render)', () => {
	it('gives each row Edit and a menu, with no Delete button on the row', () => {
		const body = html({ keys: KEYS });
		expect(body.match(/data-testid="lq-ai-alias-edit-btn"/g)).toHaveLength(2);
		expect(body.match(/data-testid="lq-ai-alias-menu"/g)).toHaveLength(2);
		expect(body).toContain('aria-label="More actions for alias smart"');
		expect(body).not.toContain('lq-ai-alias-delete-btn');
	});

	it('marks only the alias whose provider has no key set, in red with a footnote', () => {
		const body = html({ keys: KEYS });
		expect(row(body, 'smart')).not.toContain('key not set');
		expect(row(body, ALIASES[1].name)).toContain('· key not set');
		expect(body).toContain('data-testid="lq-ai-alias-no-key-note"');
	});

	it('marks nothing without key status, and nothing when every key is set', () => {
		for (const keys of [null, [key('ollama-local', true), key('openai-prod', true)]]) {
			const body = html({ keys });
			expect(body).not.toContain('key not set');
			expect(body).not.toContain('lq-ai-alias-no-key-note');
		}
	});

	it('keeps the empty state', () => {
		const body = render(AliasTable, { props: { aliases: [] } }).body;
		expect(body).toContain('No aliases configured.');
	});
});

describe('Delete an alias', () => {
	it('asks the question the confirm dialog asked, word for word', () => {
		expect(aliasDeleteConfirmTitle({ name: 'smart' })).toBe(
			'Delete alias "smart"? This cannot be undone.'
		);
	});

	const table = readFileSync(resolve(__dirname, '../../components/AliasTable.svelte'), 'utf8');
	const page = readFileSync(
		resolve(__dirname, '../../../../routes/lq-ai/admin/models/+page.svelte'),
		'utf8'
	);

	it('is a destructive menu item, so it confirms inside the menu, and is off while busy', () => {
		const item = table.slice(table.indexOf("id: 'delete'"), table.indexOf('onSelect: () => void deleteThen(alias)'));
		expect(item).toContain('destructive: true');
		expect(item).toContain('disabled: busy');
		expect(item).toContain('confirmTitle: aliasDeleteConfirmTitle(alias)');
		expect(item).toContain("confirmLabel: 'Delete'");
		expect(table).toContain('onAfterConfirm={afterConfirm}');
		// Once the handler has run, focus left on the page body (the row went) moves to the table.
		expect(table).toMatch(/await onDelete\(alias\);\s*await tick\(\);/);
		expect(table).toMatch(/if \(!active \|\| active === document\.body \|\| !active\.isConnected\) rootEl\.focus\(\);/);
	});

	it('reaches the page handler only through the menu, and the handler sends the same request', () => {
		expect(page).not.toMatch(/\bconfirm\(/);
		expect(page).toContain('onDelete={handleDelete}');
		const handler = page.slice(page.indexOf('async function handleDelete'), page.indexOf('function describeError'));
		expect(handler).toContain('await adminApi.deleteAlias(alias.name);');
		expect(handler).toContain('invalidateModelPickerCache();');
	});
});

describe('the Models page (source)', () => {
	const page = readFileSync(
		resolve(__dirname, '../../../../routes/lq-ai/admin/models/+page.svelte'),
		'utf8'
	);

	it('keeps its guard before any request, the key status included', () => {
		const guard = page.indexOf('if (!$auth.user.is_admin) {');
		const home = page.indexOf("goto('/lq-ai');", guard);
		expect(guard).toBeGreaterThan(-1);
		expect(home).toBeGreaterThan(guard);
		expect(page.slice(home)).toMatch(/^goto\('\/lq-ai'\);\s*return;/);
		expect(home).toBeLessThan(page.indexOf('adminApi.listProviderKeys()'));
		expect(home).toBeLessThan(page.indexOf('adminApi.listAliases(),'));
	});

	it('reads the key status on its own, so its failure never stops the aliases loading', () => {
		expect(page).toMatch(/const keyRequest = adminApi\.listProviderKeys\(\)\.then\(/);
		expect(page).not.toMatch(/Promise\.all\(\[[^\]]*listProviderKeys/);
		expect(page).toContain('data-testid="lq-ai-alias-key-status-unknown"');
	});

	it('says when a Delete failed, once: on the page while no form is open', () => {
		expect(page).toMatch(/\{#if serverError && editing === null\}/);
		const alert = page.slice(page.indexOf('{#if serverError && editing === null}'));
		expect(alert.slice(0, alert.indexOf('{/if}'))).toContain('role="alert"');
	});

	it('puts New alias in the header only while no form is open, and waits for the list', () => {
		expect(page).toMatch(/editing === null\s*\?\s*\[/);
		expect(page).toMatch(/label: 'New alias',\s*variant: 'primary',\s*disabled: loading,\s*onSelect: \(\) => \(editing = 'new'\)/);
		expect(page).toContain("testId: 'lq-ai-admin-new-alias'");
	});
});

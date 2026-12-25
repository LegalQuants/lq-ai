import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';

import type { Alias, ProviderKeyStatus } from '../../api/admin';
import AliasTable from '../../components/AliasTable.svelte';
import { aliasDeleteConfirmTitle } from '../overview';
import { count, functionBody, scriptOf } from './source';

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
		const start = table.indexOf("id: 'delete'");
		const end = table.indexOf('onSelect: () => void deleteThen(alias)', start);
		expect(start).toBeGreaterThanOrEqual(0);
		expect(end).toBeGreaterThan(start);
		const item = table.slice(start, end);
		expect(table).toContain('rowId={alias.name}');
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

	it('loads only through the admin guard (guardThen, unit-tested in gates.test.ts), key status included', () => {
		const script = scriptOf(page);
		expect(script).toContain('onMount(bootstrap);');
		// Defined once and run only on mount.
		expect(count(script, 'bootstrap(')).toBe(1);
		expect(count(script, 'onMount(')).toBe(1);
		expect(functionBody(script, 'function bootstrap(')).toMatch(
			/\{\s*(\/\/[^\n]*\s*)*return guardThen\(\$auth\.user, goto, '\/lq-ai\/admin\/models', loadAll\);\s*\}/
		);
		expect(count(script, 'loadAll')).toBe(2);
		expect(script).not.toMatch(/is_admin|\$auth\.user\./);
		const loader = functionBody(script, 'async function loadAll(');
		for (const call of ['adminApi.listProviderKeys(', 'adminApi.getAdminConfig(', 'modelsApi.listModels(']) {
			expect(count(script, call), call).toBe(1);
			expect(loader, call).toContain(call);
		}
		// The aliases are read on load and again by refreshList after the person's own changes.
		expect(loader).toContain('adminApi.listAliases(');
		expect(count(script, 'adminApi.listAliases(')).toBe(2);
		expect(functionBody(script, 'async function refreshList(')).toContain('adminApi.listAliases(');
	});

	it('reads the key status on its own, so its failure never stops the aliases loading', () => {
		expect(page).toMatch(/const keyRequest = adminApi\.listProviderKeys\(\)\.then\(/);
		expect(page).not.toMatch(/Promise\.all\(\[[^\]]*listProviderKeys/);
		expect(page).toContain('data-testid="lq-ai-alias-key-status-unknown"');
		expect(page).toContain("console.error('admin: provider key status failed');");
	});

	it('says when a Delete failed, beside the table even with a form open', () => {
		expect(page).toMatch(/\{#if deleteError\}/);
		const alert = page.slice(page.indexOf('{#if deleteError}'));
		const block = alert.slice(0, alert.indexOf('{/if}'));
		expect(block).toContain('role="alert"');
		expect(block).toContain('{deleteError}');
	});

	it('keeps a Delete error out of the forms, and shows the server’s message', () => {
		const handler = functionBody(page, 'async function handleDelete(');
		// Delete writes only its own error, never the forms' serverError.
		expect(handler).not.toContain('serverError');
		expect(handler).toContain('deleteError = null;');
		expect(handler).toContain('deleteError = e instanceof Error ? e.message : String(e);');
		// Only the next Delete clears it: opening a form must not.
		expect(count(page, 'deleteError = null;')).toBe(1);
		expect(count(handler, 'deleteError = null;')).toBe(1);
		expect(page).not.toMatch(/\$:[^\n]*deleteError/);
		// serverError now reaches only the two forms.
		expect(page.match(/\{serverError\}/g)?.length).toBe(2);
	});

	it('puts New alias in the header only while no form is open, and waits for the list', () => {
		expect(page).toMatch(/editing === null\s*\?\s*\[/);
		expect(page).toMatch(/label: 'New alias',\s*variant: 'primary',\s*disabled: loading \|\| busy,\s*onSelect: \(\) => \(editing = 'new'\)/);
		expect(page).toContain("testId: 'lq-ai-admin-new-alias'");
	});
});

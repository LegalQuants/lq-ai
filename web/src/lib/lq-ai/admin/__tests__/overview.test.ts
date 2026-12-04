import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { Alias, ProviderKeyStatus } from '../../api/admin';
import type { AuditLogEntry } from '../../api/auditLog';
import { ADMIN_AREAS } from '../../nav';
import {
	LOADING,
	STATIC_LINES,
	aliasKeyState,
	aliasesWithoutKey,
	auditLine,
	intakeLine,
	modelsLine,
	outcomeOf,
	providerKeysLine,
	researchLine,
	type Outcome
} from '../overview';

const FAILED = { state: 'failed' } as const;
const ok = <T>(value: T): Outcome<T> => ({ state: 'ok', value });

const alias = (name: string, provider: string): Alias => ({ name, provider, model: 'm', fallback: [] });
const key = (provider: string, configured: boolean, last4: string | null = null): ProviderKeyStatus => ({
	provider,
	type: 'openai',
	configured,
	last4,
	source: configured ? 'env' : null
});

const ALIASES = [alias('smart', 'ollama-local'), alias('embedding', 'openai-prod')];
const KEYS = [key('ollama-local', true), key('openai-prod', false)];

describe('aliasKeyState', () => {
	it('is ready when the provider is configured or has a key, as the Provider keys page counts it', () => {
		expect(aliasKeyState(alias('a', 'p'), [key('p', true)])).toBe('ready');
		expect(aliasKeyState(alias('a', 'p'), [key('p', false, 'abcd')])).toBe('ready');
	});

	it('is not set only when the provider has a row with neither', () => {
		expect(aliasKeyState(alias('a', 'p'), [key('p', false)])).toBe('not-set');
	});

	it('is unknown, never "not set", without status or without a row for the provider', () => {
		expect(aliasKeyState(alias('a', 'p'), null)).toBe('unknown');
		expect(aliasKeyState(alias('a', 'p'), [key('other', false)])).toBe('unknown');
		expect(aliasesWithoutKey(ALIASES, null)).toEqual([]);
	});
});

describe('modelsLine', () => {
	it('counts the aliases and names the one with no provider key set, as a problem', () => {
		expect(modelsLine(ok({ data: ALIASES }), ok({ provider_keys: KEYS }))).toEqual({
			text: '2 aliases · the embedding alias has no provider key set',
			tone: 'problem'
		});
	});

	it('names every alias with no key set when there are several', () => {
		const line = modelsLine(
			ok({ data: [...ALIASES, alias('fast', 'openai-prod')] }),
			ok({ provider_keys: KEYS })
		);
		expect(line).toEqual({
			text: '3 aliases · 2 aliases have no provider key set (embedding, fast)',
			tone: 'problem'
		});
	});

	it('is neutral when every alias has a key, and singular for one alias', () => {
		expect(modelsLine(ok({ data: [ALIASES[0]] }), ok({ provider_keys: KEYS }))).toEqual({
			text: '1 alias',
			tone: 'neutral'
		});
	});

	it('says the key status is unknown when that request failed, never red', () => {
		expect(modelsLine(ok({ data: ALIASES }), FAILED)).toEqual({
			text: '2 aliases · provider key status unknown',
			tone: 'muted'
		});
	});

	it('says it could not load the aliases when that request failed, whatever the keys say', () => {
		expect(modelsLine(FAILED, ok({ provider_keys: KEYS }))).toEqual({
			text: 'Could not load the aliases',
			tone: 'muted'
		});
		expect(modelsLine(LOADING, LOADING).text).toBe('Loading…');
	});
});

describe('the other status lines', () => {
	it('gives the latest audit entry, or none, or a failure', () => {
		const entry = { timestamp: '2026-10-20T23:23:11Z' } as AuditLogEntry;
		expect(auditLine(ok({ items: [entry] })).text).toMatch(/^Last entry /);
		expect(auditLine(ok({ items: [] })).text).toBe('No entries yet');
		expect(auditLine(FAILED)).toEqual({ text: 'Could not load the latest entry', tone: 'muted' });
	});

	it('counts configured providers the way the Provider keys page shows them', () => {
		expect(providerKeysLine(ok({ provider_keys: [...KEYS, key('x', false, '1234')] })).text).toBe(
			'2 of 3 providers configured'
		);
		expect(providerKeysLine(ok({ provider_keys: [] })).text).toBe(
			'No providers are configured on this gateway'
		);
		expect(providerKeysLine(FAILED).text).toBe('Could not load the provider keys');
	});

	it('counts enabled research sources', () => {
		const src = (enabled: boolean) => ({
			type: 't',
			enabled,
			name: null,
			has_key: false,
			key_required: false,
			egress_tier: null
		});
		expect(researchLine(ok({ tool_providers: [src(true), src(false), src(false)] })).text).toBe(
			'1 of 3 sources enabled'
		);
		expect(researchLine(FAILED).text).toBe('Could not load the research sources');
	});

	it('counts connected intake bridges', () => {
		expect(intakeLine(ok({ slack_workspaces: [], teams_tenants: [] })).text).toBe(
			'No Slack workspace or Teams tenant connected'
		);
		const one = { id: '1' } as never;
		expect(intakeLine(ok({ slack_workspaces: [one], teams_tenants: [one, one] })).text).toBe(
			'1 Slack workspace and 2 Teams tenants connected'
		);
		expect(intakeLine(FAILED).text).toBe('Could not load the intake bridges');
	});

	it('only ever marks the missing alias key as a problem', () => {
		const lines = [
			auditLine(FAILED),
			providerKeysLine(ok({ provider_keys: [key('a', false)] })),
			researchLine(ok({ tool_providers: [] })),
			intakeLine(FAILED)
		];
		for (const line of lines) expect(line.tone).not.toBe('problem');
	});

	it('turns settled promises into outcomes', () => {
		expect(outcomeOf({ status: 'fulfilled', value: 1 })).toEqual({ state: 'ok', value: 1 });
		expect(outcomeOf({ status: 'rejected', reason: new Error('x') })).toEqual({ state: 'failed' });
	});

	it('gives every area a line: requested or described', () => {
		const requested = ['audit-log', 'models', 'provider-keys', 'research-sources', 'intake-bridges'];
		for (const area of ADMIN_AREAS)
			expect(requested.includes(area.id) || Boolean(STATIC_LINES[area.id]), area.id).toBe(true);
	});
});

describe('the overview page (source)', () => {
	const source = readFileSync(
		resolve(__dirname, '../../../../routes/lq-ai/admin/+page.svelte'),
		'utf8'
	);

	it('guards as the audit log does, before any request', () => {
		const signIn = source.indexOf("goto('/lq-ai/login')");
		const notAdmin = source.indexOf('if (!$auth.user.is_admin) {');
		const home = source.indexOf("goto('/lq-ai');");
		const firstRequest = source.indexOf('Promise.allSettled');
		expect(signIn).toBeGreaterThan(-1);
		expect(notAdmin).toBeGreaterThan(signIn);
		expect(home).toBeGreaterThan(notAdmin);
		expect(firstRequest).toBeGreaterThan(home);
		// The guard returns before the request on both branches.
		expect(source.slice(signIn, firstRequest).match(/return;/g)).toHaveLength(2);
	});

	it('draws nothing until the guard has passed', () => {
		expect(source).toMatch(/allowed = true;\s*const \[a, b, c, d, e\] = await Promise\.allSettled/);
		const gate = source.indexOf('{#if allowed}');
		expect(gate).toBeGreaterThan(-1);
		expect(gate).toBeLessThan(source.indexOf('{#each entries'));
	});

	it('draws each line from a reactive value, so it redraws when its request settles', () => {
		// A function the template calls hides `lines` from Svelte's tracking:
		// the lines would stay "Loading…" (seen in the browser before this pin).
		expect(source).toMatch(/\$: entries = ADMIN_AREAS\.map\(/);
		expect(source).toContain('{#each entries as { area, line } (area.id)}');
		expect(source).not.toMatch(/\{@const line = /);
	});

	it('makes only read requests', () => {
		const calls = [...source.matchAll(/(adminApi|auditLogApi|intakeBridgesApi)\.(\w+)\(/g)].map(
			(m) => `${m[1]}.${m[2]}`
		);
		expect(calls).toEqual([
			'auditLogApi.listAuditLog',
			'adminApi.listAliases',
			'adminApi.listProviderKeys',
			'adminApi.listToolProviders',
			'intakeBridgesApi.listIntakeBridges'
		]);
	});
});

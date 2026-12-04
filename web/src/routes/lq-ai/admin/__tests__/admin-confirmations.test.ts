/**
 * Every destructive or access-changing Admin action reaches its request only
 * through `confirmThen` (admin/gates.ts, unit-tested in gates.test.ts), with
 * main's question word for word. These source checks pin that each request is
 * called once, only inside the function or callback `confirmThen` runs, and
 * that the confirmation asks the right question. Delete alias, which moved
 * into a row menu, is pinned in models.test.ts.
 */
import { describe, expect, it } from 'vitest';

import { adminSource, count, functionBody } from '$lib/lq-ai/admin/__tests__/source';

/**
 * `request` is called once in the page, inside `inner` (the function the
 * confirmation runs), and `inner` is called once: as the run argument of a
 * `confirmThen` that asks `question`.
 */
function onlyAfterConfirming(source: string, outer: string, inner: string, question: string, request: string): void {
	expect(count(source, request), request).toBe(1);
	expect(functionBody(source, `async function ${inner}(`)).toContain(request);
	// Called only from the confirmation: its definition plus one call.
	expect(count(source, `${inner}(`), inner).toBe(2);
	const body = functionBody(source, `async function ${outer}(`);
	const ask = body.indexOf('await confirmThen(');
	expect(ask, `${outer} asks`).toBeGreaterThan(-1);
	expect(body.slice(ask)).toMatch(/^await confirmThen\(\s*confirm,/);
	const asked = body.indexOf(question);
	expect(asked, question).toBeGreaterThan(ask);
	expect(body.indexOf(`${inner}(`)).toBeGreaterThan(asked);
	// Nothing else in the outer function: the confirmation is the whole of it.
	expect(count(body, ';')).toBe(1);
}

describe('Admin confirmations go through confirmThen, with main’s wording', () => {
	it('Provider keys: Revoke', () => {
		onlyAfterConfirming(
			adminSource('provider-keys/+page.svelte'),
			'revoke',
			'revokeConfirmed',
			'`Revoke the runtime key for "${provider}"? Requests routed to it will fail ` +\n\t\t\t\t`until a new key is set. (A key set in the launcher .env is removed there, not here.)`',
			'adminApi.revokeProviderKey('
		);
	});

	it('Research sources: Disable', () => {
		onlyAfterConfirming(
			adminSource('research-sources/+page.svelte'),
			'disable',
			'disableConfirmed',
			'`Disable ${label(type)}? Research will stop using it.`',
			'adminApi.deleteToolProvider('
		);
	});

	it('Intake bridges: disconnect Slack and Teams', () => {
		const source = adminSource('intake-bridges/+page.svelte');
		onlyAfterConfirming(
			source,
			'uninstallSlack',
			'uninstallSlackConfirmed',
			'`Disconnect Slack workspace "${slackDisplayName(row)}"? The bot ` +',
			'intakeBridgesApi.deleteSlackWorkspace('
		);
		onlyAfterConfirming(
			source,
			'uninstallTeams',
			'uninstallTeamsConfirmed',
			'`Disconnect Microsoft 365 tenant "${teamsDisplayName(row)}"? The bot ` +',
			'intakeBridgesApi.deleteTeamsTenant('
		);
	});

	it('Matter access: remove or lift a screen, and transfer ownership', () => {
		const source = adminSource('matters/+page.svelte');
		expect(count(source, 'api.remove(')).toBe(1);
		expect(source).toMatch(
			/on:click=\{\(\) =>\s*confirmThen\(\s*confirm,\s*member\.role === 'blocked'\s*\?\s*'Lift this screen\? Organisation-wide sharing may restore access\.'\s*:\s*'Remove this person from the roster\?',\s*\(\) =>\s*action\(\s*\(\) => api\.remove\(/
		);
		expect(count(source, 'api.transfer(')).toBe(1);
		expect(source).toMatch(
			/on:click=\{\(\) =>\s*confirmThen\(\s*confirm,\s*'Transfer ownership and custody of the matter’s work\? This change is recorded in the audit log\.',\s*\(\) =>\s*action\(\s*\(\) => api\.transfer\(/
		);
		// No other confirm dialog left on the page.
		expect(count(source, 'confirm(')).toBe(0);
	});

	it('Community skills: choosing Install only asks; the install runs from the confirmation step', () => {
		const source = adminSource('community-skills/+page.svelte');
		const request = functionBody(source, 'function requestInstallation(');
		expect(request).toContain('installationRequest(d, target, selectedTeam)');
		expect(request).not.toMatch(/\binstall\(/);
		// One call to install(): inside the confirmation step's block.
		const calls = [...source.matchAll(/\binstall\(/g)].map((m) => m.index!);
		const definition = source.indexOf('async function install(');
		const others = calls.filter((i) => i !== definition + 'async function '.length);
		expect(others).toHaveLength(1);
		const block = source.indexOf('{#if installationConfirmation}');
		expect(block).toBeGreaterThan(-1);
		expect(others[0]).toBeGreaterThan(block);
		expect(others[0]).toBeLessThan(source.indexOf('{/if}', block));
		expect(source).toContain('Confirm installation');
	});
});

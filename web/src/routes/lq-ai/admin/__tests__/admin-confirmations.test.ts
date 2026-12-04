/**
 * The Admin redesign (P2.10) moves one confirmation, Delete alias, into the
 * row's menu (models.test.ts pins it). Every other destructive or access
 * changing Admin action keeps its confirm dialog, word for word, before its
 * request. These source-level pins catch a restyle that drops one.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(__dirname, '..', path), 'utf8');

/** The confirm text appears, and comes before the request it guards. */
function confirmsBefore(source: string, text: string, request: string): void {
	const at = source.indexOf(text);
	expect(at, text).toBeGreaterThan(-1);
	const call = source.indexOf(request, at);
	expect(call, request).toBeGreaterThan(at);
	// The confirm call itself sits just before its text (a ternary's second
	// question is a line further on).
	expect(source.lastIndexOf('confirm(', at)).toBeGreaterThan(at - 200);
}

describe('Admin confirmations kept as they were', () => {
	it('Provider keys: Revoke', () => {
		confirmsBefore(
			read('provider-keys/+page.svelte'),
			'`Revoke the runtime key for "${provider}"? Requests routed to it will fail ` +',
			'adminApi.revokeProviderKey(provider)'
		);
	});

	it('Research sources: Disable', () => {
		confirmsBefore(
			read('research-sources/+page.svelte'),
			'`Disable ${label(type)}? Research will stop using it.`',
			'adminApi.deleteToolProvider(type)'
		);
	});

	it('Intake bridges: disconnect Slack and Teams', () => {
		const source = read('intake-bridges/+page.svelte');
		confirmsBefore(
			source,
			'`Disconnect Slack workspace "${slackDisplayName(row)}"? The bot ` +',
			'intakeBridgesApi.deleteSlackWorkspace(row.id)'
		);
		confirmsBefore(
			source,
			'`Disconnect Microsoft 365 tenant "${teamsDisplayName(row)}"? The bot ` +',
			'intakeBridgesApi.deleteTeamsTenant(row.id)'
		);
	});

	it('Matter access: remove, lift a screen, transfer ownership', () => {
		const source = read('matters/+page.svelte');
		confirmsBefore(
			source,
			"'Lift this screen? Organisation-wide sharing may restore access.'",
			'api.remove(selected!.id, member.user_id, reason)'
		);
		confirmsBefore(source, "'Remove this person from the roster?'", 'api.remove(');
		confirmsBefore(
			source,
			"'Transfer ownership and custody of the matter’s work? This change is recorded in the audit log.'",
			'api.transfer(selected!.id, newOwner, formerRole, reason)'
		);
	});

	it('Community skills: the install confirmation step stays', () => {
		const source = read('community-skills/+page.svelte');
		expect(source).toContain('Confirm installation');
		expect(source).toContain('installationConfirmation = null');
	});
});

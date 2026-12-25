import { afterEach, describe, expect, it, vi } from 'vitest';

import {
	adminGate,
	confirmThen,
	confirmed,
	guardThen,
	installationRequest,
	redirectNonAdmin
} from '../gates';

afterEach(() => {
	vi.restoreAllMocks();
});

describe('redirectNonAdmin', () => {
	it('replaces the Admin address in history, so Back does not return to it', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		const denied: Array<[{ is_admin?: boolean; role?: string } | null, string]> = [
			[null, '/lq-ai/login'],
			[{}, '/lq-ai'],
			[{ is_admin: false }, '/lq-ai'],
			[{ is_admin: false, role: 'admin' }, '/lq-ai']
		];
		for (const [user, target] of denied) {
			const go = vi.fn();
			await redirectNonAdmin(user, go, '/lq-ai/admin/matters');
			expect(go.mock.calls).toEqual([[target, { replaceState: true }]]);
		}
	});

	it('leaves an admin where they are', async () => {
		const go = vi.fn();
		await redirectNonAdmin({ is_admin: true }, go, '/lq-ai/admin/matters');
		expect(go).not.toHaveBeenCalled();
	});
});

describe('adminGate', () => {
	it('lets in only a signed-in person with the is_admin flag', () => {
		expect(adminGate(null)).toBe('sign-in');
		expect(adminGate(undefined)).toBe('sign-in');
		expect(adminGate({ is_admin: false })).toBe('not-admin');
		expect(adminGate({})).toBe('not-admin');
		// The admin role alone does not pass: the pages and the api check the flag.
		expect(adminGate({ is_admin: false, role: 'admin' } as { is_admin: boolean })).toBe('not-admin');
		expect(adminGate({ is_admin: true })).toBe('allowed');
	});
});

describe('guardThen', () => {
	it('sends a signed-out person to sign-in and loads nothing', async () => {
		const go = vi.fn();
		const load = vi.fn();
		expect(await guardThen(null, go, '/lq-ai/admin', load)).toBe(false);
		expect(go).toHaveBeenCalledWith('/lq-ai/login');
		expect(load).not.toHaveBeenCalled();
	});

	it('sends a non-admin back to /lq-ai, warns, and loads nothing', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		const go = vi.fn();
		const load = vi.fn();
		expect(await guardThen({ is_admin: false }, go, '/lq-ai/admin/models', load)).toBe(false);
		expect(go).toHaveBeenCalledWith('/lq-ai');
		expect(go).toHaveBeenCalledTimes(1);
		expect(load).not.toHaveBeenCalled();
		expect(warn).toHaveBeenCalledWith('non-admin attempted /lq-ai/admin/models; redirecting');
	});

	it('loads for an admin, waits for the load, and goes nowhere', async () => {
		const go = vi.fn();
		const order: string[] = [];
		const load = vi.fn(async () => {
			await Promise.resolve();
			order.push('loaded');
		});
		expect(await guardThen({ is_admin: true }, go, '/lq-ai/admin', load)).toBe(true);
		order.push('returned');
		expect(load).toHaveBeenCalledTimes(1);
		expect(order).toEqual(['loaded', 'returned']);
		expect(go).not.toHaveBeenCalled();
	});
});

describe('confirmations', () => {
	it('counts only a literal yes', () => {
		expect(confirmed(() => true, 'q')).toBe(true);
		expect(confirmed(() => false, 'q')).toBe(false);
		expect(confirmed((() => 'yes') as unknown as (m: string) => boolean, 'q')).toBe(false);
	});

	it('asks the exact question, and runs the request only on yes', async () => {
		const ask = vi.fn(() => false);
		const run = vi.fn();
		expect(await confirmThen(ask, 'Revoke the key?', run)).toBe(false);
		expect(ask).toHaveBeenCalledWith('Revoke the key?');
		expect(run).not.toHaveBeenCalled();

		const yes = vi.fn(() => true);
		expect(await confirmThen(yes, 'Revoke the key?', run)).toBe(true);
		expect(run).toHaveBeenCalledTimes(1);
	});

	it('asks before running, never after', async () => {
		const order: string[] = [];
		await confirmThen(
			() => {
				order.push('ask');
				return true;
			},
			'q',
			() => order.push('run')
		);
		expect(order).toEqual(['ask', 'run']);
	});
});

describe('installationRequest', () => {
	it('only ever produces the request to confirm, with the chosen team', () => {
		const team = { id: 't' };
		expect(installationRequest('d', 'team', team)).toEqual({ detail: 'd', target: 'team', team });
		expect(installationRequest('d', 'user', team)).toEqual({ detail: 'd', target: 'user', team: undefined });
	});

	it('asks nothing for a team install with no team chosen', () => {
		expect(installationRequest('d', 'team', undefined)).toBeNull();
	});
});

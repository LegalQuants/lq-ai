/**
 * The Admin layout's gate: nothing of Admin renders without the `is_admin`
 * flag, for every page under it. Server render with the SvelteKit modules
 * stubbed; the redirect runs on mount, so it is checked in the source here
 * and by behaviour in lib/lq-ai/admin/__tests__/gates.test.ts.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$app/stores', async () => {
	const { readable } = await import('svelte/store');
	return { page: readable({ url: new URL('http://localhost/lq-ai/admin/audit-log') }) };
});

import { auth, clearSession, setUser } from '$lib/lq-ai/auth/store';
import type { User } from '$lib/lq-ai/types';
import Layout from '../+layout.svelte';

const user = (extra: Partial<User>): User => ({
	id: '1',
	email: 'a@example.invalid',
	is_admin: false,
	must_change_password: false,
	mfa_enabled: false,
	created_at: '2026-01-01T00:00:00Z',
	...extra
});

function body(): string {
	const children = createRawSnippet(() => ({ render: () => '<p>privileged page</p>' }));
	return render(Layout, { props: { children, $$slots: { default: true } } }).body;
}

afterEach(() => {
	clearSession();
});

describe('Admin layout gate', () => {
	it('renders the page, and no tab row, for an admin', () => {
		setUser(user({ is_admin: true }));
		const html = body();
		expect(html).toContain('privileged page');
		expect(html).not.toContain('<nav');
	});

	it.each([
		['signed out', null],
		['a member', user({ role: 'member' })],
		['a role-only admin', user({ role: 'admin' })],
		['an admin role with no flag', user({ is_admin: undefined, role: 'admin' })]
	] as Array<[string, User | null]>)('renders nothing for %s', (_name, who) => {
		auth.update((state) => ({ ...state, user: who }));
		const html = body();
		expect(html).not.toContain('privileged page');
		expect(html).not.toContain('<div');
		expect(html).not.toContain('<nav');
	});

	it('redirects through the shared gate from mount on, whenever the gate stops passing', () => {
		const source = readFileSync(resolve(__dirname, '../+layout.svelte'), 'utf8');
		expect(source).toMatch(/onMount\(\(\) => \{\s*mounted = true;\s*\}\);/);
		expect(source).toMatch(
			/\$: if \(mounted && !allowed && !redirected\) \{\s*redirected = true;\s*void redirectNonAdmin\(\$auth\.user, goto, \$page\.url\.pathname\);\s*\}/
		);
	});
});

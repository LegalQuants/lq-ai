/**
 * Home's sections rendered to HTML in node (`svelte/server`), one state at a time: the recent
 * matters and chats in loading, error, empty and full states (each with its own single alert),
 * the governance marks on a matter card, the getting-started card, the data line and the tools.
 * SSR runs no `onMount`, so the loaders are not exercised here (see home.test.ts).
 */
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import HomeRecentMatters from '../components/HomeRecentMatters.svelte';
import HomeRecentChats from '../components/HomeRecentChats.svelte';
import HomeChecklistCard from '../components/HomeChecklistCard.svelte';
import GuidedDashboardTrustPanel from '../components/GuidedDashboardTrustPanel.svelte';
import GuidedDashboardWelcome from '../components/GuidedDashboardWelcome.svelte';
import FeaturedToolsRow from '../components/FeaturedToolsRow.svelte';
import { get } from 'svelte/store';
import { auth } from '../auth/store';
import { preferences, preferencesReadyFor, defaultPreferences } from '../stores/preferences';
import { CHECKLIST_STEPS } from '../home/home';
import type { Chat, Project } from '../types';

const NOW = Date.parse('2026-10-22T12:00:00Z');

function html(component: unknown, props: Record<string, unknown>): string {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	return render(component as any, { props }).body.replace(/<!--[\s\S]*?-->/g, '');
}

function alerts(body: string): number {
	return (body.match(/role="alert"/g) ?? []).length;
}

const kestrel: Project = {
	id: 'm1',
	name: 'Kestrel Logistics MSA renewal',
	slug: 'kestrel',
	description: 'Renegotiating the MSA before the March renewal.',
	owner_id: 'u1',
	privileged: false,
	attached_file_ids: ['f1', 'f2'],
	attached_skill_names: ['s1', 's2'],
	created_at: '2026-01-01T00:00:00Z',
	updated_at: '2026-10-21T09:00:00Z'
};
const larkspur: Project = {
	...kestrel,
	id: 'm2',
	name: 'Project Larkspur supplier diligence',
	privileged: true,
	minimum_inference_tier: 2,
	attached_file_ids: ['f3'],
	attached_skill_names: []
};

describe('HomeRecentMatters', () => {
	it('says it is loading, and nothing else', () => {
		const body = html(HomeRecentMatters, { state: 'loading', matters: [], now: NOW });
		expect(body).toContain('Loading…');
		expect(alerts(body)).toBe(0);
		expect(body).not.toContain('No matters yet');
	});

	it('shows its own error once, never "No matters yet"', () => {
		const body = html(HomeRecentMatters, { state: 'error', matters: [], now: NOW });
		expect(alerts(body)).toBe(1);
		expect(body).toContain("Couldn't load your matters");
		expect(body).not.toContain('No matters yet');
		expect(body).toContain('href="/lq-ai/matters"');
	});

	it('offers to start a matter when there are none', () => {
		const body = html(HomeRecentMatters, { state: 'ready', matters: [], now: NOW });
		expect(body).toContain('No matters yet');
		expect(body).toMatch(/<a href="\/lq-ai\/matters">Start a matter<\/a>/);
	});

	it('draws a card per matter with its contents, date and governance marks', () => {
		const body = html(HomeRecentMatters, { state: 'ready', matters: [kestrel, larkspur], now: NOW });
		expect(body).toContain('Recently updated matters');
		expect(body).toContain('href="/lq-ai/matters/m1"');
		expect(body).toContain('href="/lq-ai/matters/m2"');
		expect(body).toContain('2 files · 2 skills');
		expect(body).toContain('1 file');
		expect(body).toContain('Tier 2 or stronger');
		expect(body).toContain('Renegotiating the MSA');
		expect(body).toContain('<time datetime="2026-10-21T09:00:00Z">');
		expect(body).toContain('21 October 2026');
		expect(body).not.toMatch(/\d+ chats?\b/);
		// The privileged mark has a name, on the privileged card only.
		expect((body.match(/, privileged/g) ?? []).length).toBe(1);
		const second = body.slice(body.indexOf('href="/lq-ai/matters/m2"'));
		expect(second).toContain(', privileged');
	});
});

describe('HomeRecentChats', () => {
	const chats = [
		{ id: 'c1', title: 'Indemnity cap question', created_at: '2026-10-20T08:00:00Z', updated_at: '2026-10-22T08:00:00Z' },
		{ id: 'c2', title: '', created_at: '2025-12-30T08:00:00Z', updated_at: '2026-01-02T08:00:00Z' }
	] as Chat[];

	it('names the list for what it is and shows when each chat was started', () => {
		const body = html(HomeRecentChats, { state: 'ready', chats, now: NOW });
		expect(body).toContain('Chats you started most recently');
		expect(body).toContain('href="/lq-ai/chats?id=c1"');
		expect(body).toContain('class="chat-row');
		expect(body).toContain('<time datetime="2026-10-20T08:00:00Z">');
		expect(body).not.toContain('2026-10-22T08:00:00Z');
		expect(body).toContain('30 Dec 2025');
		expect(body).toContain('Untitled');
	});

	it('shows its own error once, and the empty state otherwise', () => {
		const failed = html(HomeRecentChats, { state: 'error', chats: [], now: NOW });
		expect(alerts(failed)).toBe(1);
		expect(failed).toContain("Couldn't load your chats");
		const empty = html(HomeRecentChats, { state: 'ready', chats: [], now: NOW });
		expect(alerts(empty)).toBe(0);
		expect(empty).toMatch(/No chats yet\. <a href="\/lq-ai\/chats">Start one<\/a>/);
	});
});

describe('HomeChecklistCard', () => {
	it('lists every step, links the open ones, marks the done ones, and can be hidden', () => {
		const done = Object.fromEntries(CHECKLIST_STEPS.map((s) => [s.id, s.id === 'password']));
		const body = html(HomeChecklistCard, { done });
		for (const step of CHECKLIST_STEPS) expect(body).toContain(step.label);
		expect(body).not.toContain('href="/lq-ai/change-password"');
		expect(body).toContain('href="/lq-ai/knowledge"');
		expect(body).toContain(', done');
		expect(body).toContain('aria-label="Hide getting started"');
		expect(body).not.toMatch(/of 5 done/);
	});
});

describe('Home header pieces', () => {
	it('uses only an opt-in confirmed for the current account', () => {
		const original = get(auth);
		const cached = get(preferences);
		const ready = get(preferencesReadyFor);
		try {
			auth.set({ ...original, access_token: 'fixture', user: { id: 'current' } as NonNullable<typeof original.user> });
			preferences.set({ ...defaultPreferences, autonomous_enabled: true });
			for (const owner of ['previous', null]) {
				preferencesReadyFor.set(owner);
				expect(html(FeaturedToolsRow, {})).toContain('href="/lq-ai/settings/autonomous"');
			}
			preferencesReadyFor.set('current');
			expect(html(FeaturedToolsRow, {})).toContain('href="/lq-ai/autonomous"');
		} finally {
			preferencesReadyFor.set(ready);
			preferences.set(cached);
			auth.set(original);
		}
	});

	it('the data line says where the deployment runs, no more, and keeps its destination', () => {
		const body = html(GuidedDashboardTrustPanel, {});
		expect(body).toContain("Runs in your firm's stack");
		expect(body).not.toMatch(/stays|default tier|audit on/i);
		expect(body).toMatch(/href="\/lq-ai\/trust"[^>]*>Trust &amp; Privacy</);
	});

	it('the greeting is the page h1 and the date a <time>', () => {
		const body = html(GuidedDashboardWelcome, { now: new Date(2026, 9, 20, 9) });
		expect(body).toMatch(/<h1[^>]*>Welcome back, there<\/h1>/);
		expect(body).toContain('<time class="lq-home-date');
		expect(body).toContain('datetime="2026-10-20"');
		expect(body).toContain('Tuesday, 20 October 2026');
	});

	it('the tools are the board’s pills whatever Featured tools holds, and keep every test id', () => {
		// The setting left Appearance (Q5, committee 13 December 2026); its stored value is not read.
		for (const featured_tools of ['inline', 'prominent'] as const) {
			preferences.set({ ...defaultPreferences, featured_tools });
			const pills = html(FeaturedToolsRow, {});
			expect(pills, featured_tools).toContain('lq-home-tool-pill');
			expect(pills, featured_tools).not.toContain('lq-home-tool-card');
			for (const id of ['apply-skill', 'playbooks', 'tabular', 'skill-creator', 'knowledge', 'enhance', 'autonomous'])
				expect(pills).toContain(`data-testid="lq-nav-${id}"`);
		}
		preferences.set(defaultPreferences);
	});
});

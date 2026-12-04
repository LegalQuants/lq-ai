/**
 * A skill's page (P2.4b; board #10; C47): which tab a `?tab=` link opens,
 * which tabs are drawn, the subtitle and attribution lines, and a server
 * render of the tab row with its actions.
 */
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import {
	skillAttribution,
	skillPageSubtitle,
	skillTabFromParam,
	skillTabs
} from '../skills/skillPage';
import SkillDetailTabs from '../components/SkillDetailTabs.svelte';

describe('skillTabFromParam', () => {
	it('keeps old links working: use, absent and unknown open Instructions', () => {
		expect(skillTabFromParam('use')).toBe('instructions');
		expect(skillTabFromParam(null)).toBe('instructions');
		expect(skillTabFromParam('nonsense')).toBe('instructions');
		expect(skillTabFromParam('versions')).toBe('versions');
		expect(skillTabFromParam('source')).toBe('source');
		expect(skillTabFromParam('try')).toBe('try');
	});
});

describe('skillTabs', () => {
	it('draws Instructions, Versions and View source; Try it only while open', () => {
		expect(skillTabs('instructions').map((t) => t.label)).toEqual([
			'Instructions',
			'Versions',
			'View source'
		]);
		expect(skillTabs('try').map((t) => t.id)).toEqual(['instructions', 'versions', 'source', 'try']);
	});
});

describe('subtitle and attribution', () => {
	it('"slug · version · scope"', () => {
		expect(skillPageSubtitle({ name: 'nda-review', version: '1.0.1', scope: 'builtin' })).toBe(
			'nda-review · v1.0.1 · built-in'
		);
		expect(skillPageSubtitle({ name: 'mine', version: '', scope: 'user' })).toBe('mine · personal');
		expect(skillPageSubtitle({ name: 't', version: '2', scope: 'team' })).toBe('t · v2 · team');
	});

	it('author, tags and jurisdiction, each only when declared', () => {
		expect(
			skillAttribution({
				author: 'LegalQuants',
				tags: ['contracts', 'nda'],
				jurisdiction: 'US-default'
			})
		).toBe('LegalQuants · tags: contracts, nda · jurisdiction: US-default');
		expect(skillAttribution({ author: null, tags: [], jurisdiction: undefined })).toBe('');
		expect(skillAttribution({ tags: ['nda'] })).toBe('tags: nda');
	});
});

describe('SkillDetailTabs (server render)', () => {
	it('names the tab list and marks only the open tab', () => {
		const body = render(SkillDetailTabs, {
			props: { tabs: skillTabs('versions'), activeTab: 'versions', onTabChange: () => {} }
		}).body;
		expect(body).toMatch(/role="tablist"[^>]*aria-label="Skill detail tabs"/);
		const selected = [...body.matchAll(/<button[^>]*aria-selected="true"[^>]*>([^<]*)</g)].map(
			(m) => m[1].trim()
		);
		expect(selected).toEqual(['Versions']);
		expect(body.match(/role="tab"/g)).toHaveLength(3);
	});
});

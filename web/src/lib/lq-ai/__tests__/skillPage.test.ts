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
	skillTabNavigation,
	skillTabs,
	wizardHeaderActions
} from '../skills/skillPage';
import SkillDetailTabs from '../components/SkillDetailTabs.svelte';
import SkillWizard from '../components/SkillWizard.svelte';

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

describe('skillTabNavigation', () => {
	it('sets ?tab= and replaces the history entry, so one Back leaves the skill', () => {
		const url = new URL('http://lq.test/lq-ai/skills/nda-review?tab=versions');
		expect(skillTabNavigation(url, 'source')).toEqual({
			href: '/lq-ai/skills/nda-review?tab=source',
			options: { keepFocus: true, replaceState: true }
		});
		expect(url.search).toBe('?tab=versions');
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

describe('the new-skill header actions (#11)', () => {
	const actions = (saveable: boolean, saving = false) => {
		const calls: string[] = [];
		const list = wizardHeaderActions({
			saveable,
			saving,
			save: () => void calls.push('save'),
			discard: () => calls.push('discard')
		});
		return { list, calls };
	};

	it('Cancel then Create skill, with the wizard test ids; Create waits for a saveable form', () => {
		const { list } = actions(false);
		expect(list.map((a) => [a.label, a.testId, a.variant ?? 'secondary', !!a.disabled])).toEqual([
			['Cancel', 'lq-ai-wizard-discard', 'secondary', false],
			['Create skill', 'lq-ai-wizard-save', 'primary', true]
		]);
		expect(actions(true).list[1].disabled).toBe(false);
		expect(actions(true, true).list[1].label).toBe('Saving…');
	});

	it('calls the wizard own discard and save', () => {
		const { list, calls } = actions(true);
		list[0].onSelect?.();
		list[1].onSelect?.();
		expect(calls).toEqual(['discard', 'save']);
	});

	it('the wizard footer keeps only Save draft when the page draws the actions', () => {
		const footer = (props: Record<string, unknown>) =>
			render(SkillWizard, { props: { onSave: async () => 'id', ...props } }).body;
		const inPage = footer({});
		expect(inPage).toContain('data-testid="lq-ai-wizard-save"');
		expect(inPage).toContain('data-testid="lq-ai-wizard-discard"');
		const inHeader = footer({ onActionsChange: () => {} });
		expect(inHeader).not.toContain('data-testid="lq-ai-wizard-save"');
		expect(inHeader).not.toContain('data-testid="lq-ai-wizard-discard"');
		expect(inHeader).toContain('data-testid="lq-ai-wizard-save-draft"');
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

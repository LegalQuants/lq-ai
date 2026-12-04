/**
 * P2.6 — the Playbooks list (board #15): the search, whose playbook a row is,
 * and the table rendered in node (`svelte/server`; `web/` has no DOM test
 * environment, so the execute dialog is not opened here).
 */
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import PlaybookTable from '../components/PlaybookTable.svelte';
import {
	applyLabel,
	filterPlaybooks,
	formatVersion,
	playbookOwnerNote
} from '../playbooks/playbooksList';
import type { Playbook } from '../types';

function pb(overrides: Partial<Playbook> = {}): Playbook {
	return {
		id: 'p1',
		name: 'Mutual NDA — house positions',
		contract_type: 'nda',
		description: 'Our standard positions on a mutual NDA.',
		version: '1.0.0',
		created_by: null,
		created_at: '2026-10-01T00:00:00Z',
		updated_at: '2026-10-01T00:00:00Z',
		positions: [],
		...overrides
	};
}

describe('filterPlaybooks', () => {
	const list = [
		pb({ id: 'a', name: 'Mutual NDA', contract_type: 'NDA', description: 'Confidentiality.' }),
		pb({ id: 'b', name: 'DPA — GDPR', contract_type: 'DPA-GDPR', description: 'Processor terms.' }),
		pb({ id: 'c', name: 'Résumé review', contract_type: 'Other', description: '' })
	];

	it('keeps every playbook for an empty or blank query', () => {
		expect(filterPlaybooks(list, '')).toEqual(list);
		expect(filterPlaybooks(list, '   ')).toEqual(list);
	});

	it('matches the name, the contract type or the description', () => {
		expect(filterPlaybooks(list, 'mutual').map((p) => p.id)).toEqual(['a']);
		expect(filterPlaybooks(list, 'dpa-gdpr').map((p) => p.id)).toEqual(['b']);
		expect(filterPlaybooks(list, 'processor').map((p) => p.id)).toEqual(['b']);
	});

	it('needs every word, ignoring case and accents', () => {
		expect(filterPlaybooks(list, 'NDA confidentiality').map((p) => p.id)).toEqual(['a']);
		expect(filterPlaybooks(list, 'nda processor')).toEqual([]);
		expect(filterPlaybooks(list, 'resume').map((p) => p.id)).toEqual(['c']);
	});
});

describe('playbookOwnerNote', () => {
	it('calls a shipped playbook built-in, whoever is asking', () => {
		expect(playbookOwnerNote({ created_by: null }, 'u1')).toBe('built-in');
		expect(playbookOwnerNote({ created_by: null }, null)).toBe('built-in');
	});

	it("says yours only for the caller's own", () => {
		expect(playbookOwnerNote({ created_by: 'u1' }, 'u1')).toBe('yours');
		expect(playbookOwnerNote({ created_by: 'u2' }, 'u1')).toBeNull();
		expect(playbookOwnerNote({ created_by: 'u1' }, null)).toBeNull();
	});
});

describe('formatVersion and applyLabel', () => {
	it('prefixes a version and names the playbook an Apply button applies', () => {
		expect(formatVersion('1.2.0')).toBe('v1.2.0');
		expect(formatVersion('')).toBe('');
		expect(applyLabel({ name: 'NDA — Mutual' })).toBe('Apply NDA — Mutual');
	});
});

describe('PlaybookTable', () => {
	const headers = (html: string) =>
		[...html.matchAll(/<th[^>]*scope="col"[^>]*>([\s\S]*?)<\/th>/g)].map((m) =>
			m[1].replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '').trim()
		);

	it('draws the board columns, the name as the row header, and one Apply per row', () => {
		const html = render(PlaybookTable, {
			props: {
				playbooks: [pb(), pb({ id: 'p2', name: 'Mine', created_by: 'u1' })],
				userId: 'u1',
				onApply: () => undefined
			}
		}).body;
		expect(headers(html)).toEqual(['Playbook', 'Contract type', 'Version', 'Actions']);
		expect(html.match(/data-testid="lq-playbook-row"/g)).toHaveLength(2);
		expect(html).toMatch(/<th[^>]*scope="row"[^>]*>[\s\S]*?Mutual NDA — house positions/);
		expect(html).toContain('Our standard positions on a mutual NDA.');
		expect(html.match(/data-testid="lq-playbook-apply"/g)).toHaveLength(2);
		expect(html).toContain('aria-label="Apply Mine"');
		expect(html).toContain('v1.0.0');
		// Built-in for the shipped one, yours for the caller's own.
		expect(html).toMatch(/data-testid="lq-playbook-owner"> · built-in/);
		expect(html).toMatch(/data-testid="lq-playbook-owner"> · yours/);
		// No page for a single playbook: the name is not a link.
		expect(html).not.toContain('<a ');
	});

	it("says nothing about another person's playbook", () => {
		const html = render(PlaybookTable, {
			props: { playbooks: [pb({ created_by: 'u9' })], userId: 'u1', onApply: () => undefined }
		}).body;
		expect(html).not.toContain('lq-playbook-owner');
	});
});

/**
 * P2.6 — a playbook result's position details (board #17), rendered in node
 * (`svelte/server`). They carry what the row used to expand in place, as plain
 * text, with no colour for severity or outcome (C26, C28).
 */
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import PlaybookPositionDetails from '../components/PlaybookPositionDetails.svelte';
import type { PlaybookPositionResult } from '../types';

function position(overrides: Partial<PlaybookPositionResult> = {}): PlaybookPositionResult {
	return {
		position_id: 'gov-law',
		issue: 'Governing law',
		severity_if_missing: 'medium',
		verdict: 'deviates',
		confidence: 0.82,
		matched_fallback_rank: null,
		cited_chunk_ids: ['chunk-7', 'chunk-9'],
		matched_text: 'This Agreement is governed by the laws of Singapore.',
		redline: {
			old_text: 'non-exclusive jurisdiction',
			new_text: 'exclusive jurisdiction',
			justification: 'Our standard is exclusive jurisdiction.'
		},
		justification: 'The clause gives non-exclusive jurisdiction.',
		...overrides
	};
}

const text = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

describe('PlaybookPositionDetails', () => {
	it('carries every field the row used to expand', () => {
		const html = render(PlaybookPositionDetails, { props: { position: position() } }).body;
		const t = text(html);
		expect(html).toMatch(/<h3[^>]*>Governing law<\/h3>/);
		expect(t).toContain('Medium severity · Deviates · 82% confidence');
		expect(t).toContain('The contract says');
		expect(t).toContain('This Agreement is governed by the laws of Singapore.');
		expect(t).toContain('Justification The clause gives non-exclusive jurisdiction.');
		expect(t).toContain('Suggested redline');
		expect(html).toMatch(/<del[^>]*>non-exclusive jurisdiction<\/del>/);
		expect(html).toMatch(/<ins[^>]*>exclusive jurisdiction<\/ins>/);
		expect(t).toContain('Our standard is exclusive jurisdiction.');
		expect(t).toContain('Cited chunks chunk-7 chunk-9');
	});

	it('leaves out the clause, the redline and the chunks when the run has none', () => {
		const html = render(PlaybookPositionDetails, {
			props: { position: position({ matched_text: '', redline: null, cited_chunk_ids: [] }) }
		}).body;
		const t = text(html);
		expect(t).not.toContain('The contract says');
		expect(t).not.toContain('Suggested redline');
		expect(t).not.toContain('Cited chunks');
		expect(t).toContain('Justification');
	});

	it('renders every text field as text, never as markup, and adds no h1', () => {
		const hostile = (tag: string) => `<${tag} data-x="1">${tag}</${tag}>`;
		const html = render(PlaybookPositionDetails, {
			props: {
				position: position({
					issue: '# Heading <img src=x onerror=alert(1)>',
					matched_text: '<script>alert(1)</script>',
					justification: hostile('em'),
					redline: {
						old_text: hostile('strong'),
						new_text: hostile('u'),
						justification: hostile('mark')
					},
					cited_chunk_ids: [hostile('i')]
				})
			}
		}).body;
		expect(html).not.toContain('<img');
		expect(html).not.toContain('<script>');
		for (const tag of ['em', 'strong', 'u', 'mark', 'i']) {
			expect(html).not.toContain(`<${tag} data-x`);
			expect(html).toContain(`&lt;${tag} data-x="1">${tag}&lt;/${tag}>`);
		}
		expect(html).toContain('&lt;img');
		expect(html).not.toMatch(/<h1/);
	});

	it('draws the severity as bars in ink: the filled count follows the severity', () => {
		const filled = (sev: PlaybookPositionResult['severity_if_missing']) =>
			(
				render(PlaybookPositionDetails, {
					props: { position: position({ severity_if_missing: sev }) }
				}).body.match(/lq-pbp-bar-on/g) ?? []
			).length;
		expect([filled('low'), filled('medium'), filled('high'), filled('critical')]).toEqual([
			1, 2, 3, 4
		]);
	});
});

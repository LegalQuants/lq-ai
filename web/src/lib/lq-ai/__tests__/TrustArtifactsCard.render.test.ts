/**
 * Trust & Privacy's artefacts card (interface-redesign Stage 2, P2.9; board
 * #27), rendered in node (`svelte/server`). The links became a row of pills;
 * what must not change is what they claim: the same four destinations, each
 * opening in a new tab, and the two caveats (the SBOM link goes to a
 * directory, the threat-model link to PRD section 5) still shown in full and
 * tied to their pills. A pill names a link, never a status.
 */
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import TrustArtifactsCard from '../components/TrustArtifactsCard.svelte';

const { body } = render(TrustArtifactsCard);

function text(html: string): string {
	return html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, '')
		.replace(/&amp;/g, '&')
		.replace(/\s+/g, ' ')
		.trim();
}

const pills = [...body.matchAll(/<a([^>]*class="lq-pill-link[ "][^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({
	attrs: m[1],
	href: /href="([^"]+)"/.exec(m[1])?.[1],
	describedBy: /aria-describedby="([^"]+)"/.exec(m[1])?.[1] ?? null,
	text: text(m[2])
}));

function noteText(id: string): string | null {
	const m = new RegExp(`<li id="${id}"[^>]*>([\\s\\S]*?)</li>`).exec(body);
	return m ? text(m[1]) : null;
}

describe('TrustArtifactsCard', () => {
	it('keeps the four destinations, each opening in a new tab', () => {
		expect(pills.map((p) => p.href)).toEqual([
			'https://github.com/LegalQuants/lq-ai/tree/main/docs/security',
			'https://github.com/LegalQuants/lq-ai/blob/main/docs/PRD.md#5-security--compliance',
			'https://github.com/LegalQuants/lq-ai/releases',
			'https://github.com/LegalQuants/lq-ai'
		]);
		for (const p of pills) {
			expect(p.attrs).toContain('target="_blank"');
			expect(p.attrs).toContain('rel="noopener noreferrer"');
			expect(p.text).toContain('(opens in a new tab)');
		}
	});

	it('shows each caveat in full, tied to its pill', () => {
		const [sbom, threat, releases, source] = pills;
		expect(noteText(sbom.describedBy!)).toBe(
			'SBOM (Software Bill of Materials): Directory — machine-readable SBOM ships in a future release pipeline step'
		);
		expect(noteText(threat.describedBy!)).toBe(
			'Threat model: See PRD §5 — dedicated threat-model.md is a v1.1+ deliverable'
		);
		expect(releases.describedBy).toBeNull();
		expect(source.describedBy).toBeNull();
	});

	it('names links, not statuses', () => {
		const labels = pills.map((p) => p.text.replace(' (opens in a new tab)', ''));
		expect(labels).toEqual([
			'SBOM (Software Bill of Materials)',
			'Threat model',
			'Signed releases',
			'Source code'
		]);
		for (const label of labels) {
			expect(label).not.toMatch(/verified|passed|signed off|complete|available/i);
		}
	});

	it('keeps its title and the closing note', () => {
		expect(text(/<h3[^>]*>([\s\S]*?)<\/h3>/.exec(body)?.[1] ?? '')).toBe('Trust artefacts');
		expect(text(body)).toContain(
			'Share this page with your GC or procurement team. Every link above points to a verifiable, public artefact.'
		);
	});
});

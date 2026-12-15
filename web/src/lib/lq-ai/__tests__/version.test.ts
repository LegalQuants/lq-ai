import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';

import DualBrandingFooter from '../components/DualBrandingFooter.svelte';
import { lqAiRelease, releaseLabel } from '../version';

describe('releaseLabel', () => {
	it('shows a release tag as vX.Y.Z', () => {
		expect(releaseLabel('v0.9.2')).toBe('v0.9.2');
		expect(releaseLabel('0.9.2')).toBe('v0.9.2');
		expect(releaseLabel(' v1.0.0-rc.1 ')).toBe('v1.0.0-rc.1');
	});

	it('shows nothing for a build with no release number', () => {
		expect(releaseLabel(undefined)).toBe('');
		expect(releaseLabel('')).toBe('');
		// A release dry run resolves its tag to dryrun-<sha>.
		expect(releaseLabel('dryrun-1f6adc4')).toBe('');
		expect(releaseLabel('dev-build')).toBe('');
	});
});

describe('the attribution line', () => {
	it('reads "LQ.AI · Built on Open WebUI" with the Open WebUI link when the build has no number', () => {
		// Vitest runs without LQ_AI_VERSION, as a local build does.
		expect(lqAiRelease).toBe('');
		const text = render(DualBrandingFooter)
			.body.replace(/<!--[^>]*-->/g, '')
			.replace(/<[^>]+>/g, '')
			.replace(/\s+/g, ' ')
			.trim();
		expect(text).toBe('LQ.AI · Built on Open WebUI');
		expect(render(DualBrandingFooter).body).toContain(
			'href="https://github.com/open-webui/open-webui"'
		);
	});
});

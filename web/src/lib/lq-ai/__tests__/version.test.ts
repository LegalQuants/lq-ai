import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';

import DualBrandingFooter from '../components/DualBrandingFooter.svelte';
import { releaseLabel } from '../version';

// Control the build input while exercising the real formatter and footer.
const build = vi.hoisted(() => ({ tag: '' }));
vi.mock('../version', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../version')>();
	return {
		...actual,
		get lqAiRelease() {
			return actual.releaseLabel(build.tag);
		}
	};
});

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
	it.each([
		['', 'LQ.AI · Built on Open WebUI'],
		['dryrun-1f6adc4', 'LQ.AI · Built on Open WebUI'],
		['v0.9.2', 'LQ.AI v0.9.2 · Built on Open WebUI']
	])('renders the attribution for build "%s"', (tag, expected) => {
		build.tag = tag;
		const { body } = render(DualBrandingFooter);
		const text = body
			.replace(/<!--[^>]*-->/g, '')
			.replace(/<[^>]+>/g, '')
			.replace(/&nbsp;|&#160;/g, ' ')
			.replace(/\s+/g, ' ')
			.trim();
		expect(text).toBe(expected);
		expect(body).toContain('href="https://github.com/open-webui/open-webui"');
	});
});

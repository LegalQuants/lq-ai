/**
 * §7.1 deltas shipped in Wave D.1 T20:
 *   - the browser-storage key that remembers the enhancer's tip was dismissed
 *   - >500-word "Refine" framing threshold
 *
 * `web/` has no DOM test environment, so the last tests read the components'
 * source and check that they use these functions.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isLongPrompt, markJitSeen, readJitSeen } from '../chat/promptEnhancer';

const here = dirname(fileURLToPath(import.meta.url));
const component = (name: string) => readFileSync(join(here, '../components', name), 'utf8');
const words = (n: number, separator = ' ') => Array(n).fill('word').join(separator);

describe('§7.1 Enhance Prompt — JIT + Refine framing', () => {
	let storage: Record<string, string> = {};

	beforeEach(() => {
		storage = {};
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => storage[key] ?? null,
			setItem: (key: string, value: string) => {
				storage[key] = value;
			}
		});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('remembers a dismissed tip under one fixed localStorage key', () => {
		expect(readJitSeen()).toBe(false);
		markJitSeen();
		expect(storage).toStrictEqual({ lq_ai_jit_enhance_seen: 'true' });
		expect(readJitSeen()).toBe(true);
	});

	it('prompts of up to 500 words use the "Enhance" framing', () => {
		expect(isLongPrompt('Draft an NDA for a vendor.')).toBe(false);
		expect(isLongPrompt(words(500))).toBe(false);
	});

	it('prompts of 501 words or more use the "Refine" framing', () => {
		expect(isLongPrompt(words(501))).toBe(true);
	});

	it('counts words, not the spaces and line breaks around them', () => {
		expect(isLongPrompt(`\n  ${words(500, ' \n\n ')}  \n`)).toBe(false);
	});

	it('empty composer treated as enhance (button disabled separately)', () => {
		expect(isLongPrompt('')).toBe(false);
		expect(isLongPrompt('   ')).toBe(false);
	});
});

describe('the components use those functions', () => {
	it('ChatPanel takes the Refine wording from isLongPrompt alone', () => {
		const panel = component('ChatPanel.svelte');
		expect(panel).toContain("import { isLongPrompt } from '$lib/lq-ai/chat/promptEnhancer';");
		expect(panel.match(/enhanceIsRefine\s*=.*/g)).toEqual([
			'enhanceIsRefine = isLongPrompt(composerText);'
		]);
	});

	it('the enhancer panel reads and remembers the tip through the module', () => {
		const panel = component('EnhancePromptExpansion.svelte');
		expect(panel).toContain('let jitDismissed = readJitSeen();');
		expect(panel).toMatch(
			/function dismissJit\(\): void \{\s*jitDismissed = true;\s*markJitSeen\(\);/
		);
		expect(panel).not.toMatch(/localStorage\.|lq_ai_jit_enhance_seen/);
	});
});
